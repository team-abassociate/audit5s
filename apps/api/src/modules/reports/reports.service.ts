import { Inject, Injectable, Logger } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type {
  GenerateReportRequest,
  ListReportsQuery,
  Page,
  RegenerateReportRequest,
  ReportDownloadUrl,
  ReportKind,
  ReportPayload,
  ReportSnapshot,
} from '@audit5s/contracts';
import { isAuditCompleted, istDateKey, type ScopeContext } from '@audit5s/domain';
import type { Transaction } from '@audit5s/db';
import { AppError } from '../../common/errors';
import { AuditLogService } from '../../common/audit-log/audit-log.service';
import { isUniqueViolation } from '../../common/pg-errors';
import { CONFIG, type AppConfig } from '../../config/env';
import { DomainEvents } from '../../infrastructure/queue/domain-events';
import { QUEUES, QueueService } from '../../infrastructure/queue/queue.service';
import { ObjectStorage } from '../../infrastructure/storage/object-storage';
import { reportFileName } from './report-file-name';
import { reportSubject } from './report-subject';
import { AUDITS_BEGAN_AT, freezePayload, freezeTrendPayload, auditTrend, unitTrend, zoneTrend } from './report-payload';
import { ReportTokensService, type MintedTokens } from './report-tokens.service';
import { ReportsRepository, type ReportSnapshotRow } from './reports.repository';
import { TEMPLATE_VERSION } from './templates/version';

/** The render job's payload. Small on purpose: the snapshot carries everything else. */
export interface ReportRenderJob {
  snapshotId: string;
  requestedByUserId: string;
}

const KIND_LABEL: Record<ReportKind, string> = {
  INITIAL_ZONE: 'Initial Zone Report',
  AFTER_EVIDENCE_ZONE: 'After-Evidence Report',
  MULTI_ZONE_SUMMARY: 'Summary Report',
  TREND_SUMMARY: 'Summary of Summaries',
};

/**
 * The statuses the worker may still move a snapshot out of.
 *
 * `FAILED` is in the list because the retry STACK.md §5 asks for is worthless without it:
 * attempt 1 marks the snapshot FAILED on its way out, so a guard of QUEUED/RENDERING alone
 * means attempt 2 re-renders the document, stores the PDF, and then updates no row at all —
 * a report left FAILED forever beside its own finished file. A transient failure (a
 * Chromium that could not start for want of memory) is exactly what a retry is for.
 *
 * `READY` is *not* in the list, and that is the invariant: a rendered report is immutable,
 * the worker ignores a redelivered job for one, and RS-1's trigger refuses the write even
 * if both of those were wrong. Regeneration inserts a version; it never rewrites this one.
 */
const RETRYABLE = ['QUEUED', 'RENDERING', 'FAILED'] as const;

/** How many audits a Zone report's trend chart shows, this one included. */
const ZONE_HISTORY_LENGTH = 6;
// ponytail: a bound, not a window. Past 500 audits of one Zone the oldest month would thin out.
const ZONE_MONTH_CHART_AUDITS = 500;

/** What a Super Admin can still cancel: anything not yet rendered. */
const IN_FLIGHT = ['QUEUED', 'RENDERING'] as const;

/**
 * Reports (§8.9, PART 10).
 *
 * Two rules shape everything here.
 *
 * **Never render inside an HTTP request** (STACK.md §5). `generate` freezes a payload and
 * returns `202`; a headless Chromium started on the request path would put a 1.5 GB
 * process behind a user's Generate button on an 8 GB box, which is how Postgres gets
 * OOM-killed.
 *
 * **Regeneration creates a version; nothing overwrites** (RS-1). `regenerate` is the same
 * code path as `generate` with the previous snapshot recorded as superseded, and v1 stays
 * exactly as it was issued — which is what an external certification body asking "what did
 * you send us in September" needs.
 */
@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    private readonly repository: ReportsRepository,
    private readonly tokens: ReportTokensService,
    private readonly storage: ObjectStorage,
    private readonly queue: QueueService,
    private readonly events: DomainEvents,
    private readonly auditLog: AuditLogService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  // ------------------------------------------------------------------------ generate

  async generate(scope: ScopeContext, request: GenerateReportRequest): Promise<ReportSnapshot> {
    const snapshotId = uuidv7();

    const { row, joined } = await this.freezeAndQueue(
      scope,
      request,
      snapshotId,
      null,
    );
    if (joined) return toContract(row);

    await this.auditLog.record({
      action: 'report.generated',
      resourceType: 'report',
      resourceId: snapshotId,
      unitId: row.unitId,
      // F6: the Zone and audit, so the Activity log names which Zone's report this was.
      after: {
        kind: row.kind,
        version: row.version,
        auditId: row.auditId,
        zoneLabel: reportSubject(row.payload).zoneLabel,
        ...reportDateRecord(row.payload),
      },
    });

    return toContract(row);
  }

  /**
   * `POST /reports/{snapshotId}/regenerate` — version + 1, the original untouched.
   *
   * The target and the kind come from the snapshot being regenerated rather than from the
   * request. The kind is never rewritten: the initial and the after-evidence report are
   * both always available, and which one is the requester's choice (R-23(b), withdrawn).
   *
   * R-96: so is the date it prints, unless `change` names another (or null, for the real one).
   */
  async regenerate(
    scope: ScopeContext,
    snapshotId: string,
    change?: RegenerateReportRequest,
  ): Promise<ReportSnapshot> {
    const previous = await this.mustFind(scope, snapshotId);
    if (previous.kind === 'TREND_SUMMARY' && change?.reportDate) {
      throw refuseReportDate('A summary of summaries compares several dates; it cannot print one');
    }
    const reportDate =
      change?.reportDate === undefined ? previous.payload.reportDate : (change.reportDate ?? undefined);
    const dated = reportDate ? { reportDate } : {};
    const request: GenerateReportRequest =
      previous.kind === 'TREND_SUMMARY'
        ? {
            kind: 'TREND_SUMMARY',
            unitId: previous.unitId,
            ...(previous.selectedSnapshotIds
              ? { selectedSnapshotIds: previous.selectedSnapshotIds }
              : { selectedAuditZoneIds: previous.selectedAuditZoneIds ?? [] }),
          }
        : previous.kind === 'MULTI_ZONE_SUMMARY'
        ? {
            kind: 'MULTI_ZONE_SUMMARY',
            unitId: previous.unitId,
            selectedZoneIds: previous.selectedZoneIds ?? [],
            ...(previous.selectedAuditZoneIds
              ? { selectedAuditZoneIds: previous.selectedAuditZoneIds }
              : {}),
            ...(previous.assignmentGroupId ? { assignmentGroupId: previous.assignmentGroupId } : {}),
            ...dated,
          }
        : { kind: previous.kind, auditZoneId: previous.auditZoneId!, ...dated };

    const newId = uuidv7();
    const { row, joined } = await this.freezeAndQueue(scope, request, newId, previous.id);
    if (joined) return toContract(row);

    await this.auditLog.record({
      action: 'report.generated',
      resourceType: 'report',
      resourceId: newId,
      unitId: row.unitId,
      before: { supersedes: previous.id, version: previous.version },
      // F6: the Zone and audit, so the Activity log names which Zone's report this was.
      after: {
        kind: row.kind,
        version: row.version,
        auditId: row.auditId,
        zoneLabel: reportSubject(row.payload).zoneLabel,
        ...reportDateRecord(row.payload),
      },
    });

    return toContract(row);
  }

  /**
   * The freeze, the token minting, the insert and the enqueue — **one transaction**.
   *
   * All four or none. A snapshot with no job never renders and looks like a hung report; a
   * job with no snapshot dead-letters on a missing row. pg-boss enqueues on this very
   * transaction (R-2), which is the whole reason it is the queue.
   *
   * **A second press joins the first.** When the same report — same kind, same target, same
   * selection — is already QUEUED or RENDERING, that snapshot is returned (`joined`) and
   * nothing new is frozen or queued. A double tap on Generate used to render the document
   * twice, one after the other on a concurrency-1 worker. The target lock makes the check
   * and the insert one act, so two simultaneous presses cannot both miss each other.
   */
  private async freezeAndQueue(
    scope: ScopeContext,
    request: GenerateReportRequest,
    snapshotId: string,
    supersedes: string | null,
  ): Promise<{ row: ReportSnapshotRow; joined: boolean }> {
    const reportDate = reportDateOf(request);
    try {
      return await this.repository.inTransaction(scope, async (tx) => {
        await this.repository.lockTarget(
          tx,
          'auditZoneId' in request ? request.auditZoneId : request.unitId,
        );
        const target = await this.resolveTarget(tx, request);
        const inFlight = await this.repository.findInFlight(tx, scope, {
          auditZoneId: target.auditZoneId,
          unitId: target.unitId,
          kind: request.kind,
        });
        const same = inFlight.find((row) => sameSelection(row, request));
        if (same) return { row: same, joined: true };

        const { version, supersedesSnapshotId } = await this.repository.nextVersion(tx, {
          auditZoneId: target.auditZoneId,
          unitId: target.unitId,
          kind: request.kind,
        });

        const { payload, tokens } = await this.freeze(tx, scope, {
          ...target,
          kind: request.kind,
          snapshotId,
          version,
          reportDate,
        });

        await this.repository.insertSnapshot(tx, {
          id: snapshotId,
          kind: request.kind,
          version,
          supersedesSnapshotId: supersedes ?? supersedesSnapshotId,
          unitId: target.unitId,
          auditId: target.auditId,
          auditZoneId: target.auditZoneId,
          ...chosenSelection(request),
          assignmentGroupId:
            request.kind === 'MULTI_ZONE_SUMMARY' ? (request.assignmentGroupId ?? null) : null,
          payload,
          payloadSchemaVersion: payload.schemaVersion,
          templateVersion: TEMPLATE_VERSION,
          status: 'QUEUED',
          generatedByUserId: scope.actor.userId,
          generatedAt: new Date(payload.generatedAt),
        });

        // After the snapshot row, because a token references it — and before the commit,
        // so a link never outlives a report that rolled back.
        if (tokens) await this.tokens.persist(tx, tokens);

        await this.queue.sendInTransaction(
          tx,
          QUEUES.reportRender,
          { snapshotId, requestedByUserId: scope.actor.userId } satisfies ReportRenderJob,
          // STACK.md §5: "120s job timeout, one retry, then a visible dead-letter."
          { retryLimit: 1, expireInSeconds: Math.ceil(this.config.REPORT_RENDER_TIMEOUT_MS / 1000) },
        );

        const row: ReportSnapshotRow = {
          id: snapshotId,
          kind: request.kind,
          version,
          supersedesSnapshotId: supersedes ?? supersedesSnapshotId,
          unitId: target.unitId,
          auditId: target.auditId,
          auditZoneId: target.auditZoneId,
          ...chosenSelection(request),
          assignmentGroupId:
            request.kind === 'MULTI_ZONE_SUMMARY' ? (request.assignmentGroupId ?? null) : null,
          payload,
          payloadSchemaVersion: payload.schemaVersion,
          templateVersion: TEMPLATE_VERSION,
          status: 'QUEUED' as const,
          pdfObjectKey: null,
          pdfChecksumSha256: null,
          pageCount: null,
          generatedByUserId: scope.actor.userId,
          generatedByName: payload.generatedByName,
          generatedAt: new Date(payload.generatedAt),
          renderedAt: null,
          failedReason: null,
          withdrawnAt: null,
          withdrawnByUserId: null,
          createdAt: new Date(payload.generatedAt),
          updatedAt: new Date(payload.generatedAt),
        };
        return { row, joined: false };
      });
    } catch (error) {
      if (isUniqueViolation(error, 'report_snapshot_zone_version_key')) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Another report for this Zone was generated a moment ago. Reload the version history.',
        );
      }
      throw error;
    }
  }

  /** Validates the request against §10.2's first line and resolves what to freeze. */
  private async resolveTarget(
    tx: Transaction,
    request: GenerateReportRequest,
  ): Promise<{
    unitId: string;
    auditId: string | null;
    auditZoneId: string | null;
    auditZoneIds: string[];
    /** R-75: a unit-wise summary of summaries' Summary reports. */
    snapshotIds?: string[];
    /** R-75: audits of several Zones, compared audit by audit across the Unit. */
    unitWide?: boolean;
  }> {
    if (request.kind === 'TREND_SUMMARY') return this.resolveTrend(tx, request);

    if (request.kind === 'MULTI_ZONE_SUMMARY' && request.selectedAuditZoneIds) {
      const auditZoneIds = await this.repository.resolveChosenAuditZones(
        tx,
        request.unitId,
        request.selectedAuditZoneIds,
      );
      const missing = new Set(request.selectedAuditZoneIds).size - auditZoneIds.length;
      if (missing > 0) {
        // Summarising the rest would print a document that quietly leaves out what was
        // asked for. The Super Admin chose these Zones one by one; say which did not count.
        throw AppError.validation(
          `${missing} of the chosen Zones ${missing === 1 ? 'is' : 'are'} not a finished Zone of a ` +
            'finished audit in this Unit',
          [
            {
              field: 'selectedAuditZoneIds',
              message: 'Choose finished Zones of finished audits in this Unit',
            },
          ],
        );
      }
      return { unitId: request.unitId, auditId: null, auditZoneId: null, auditZoneIds };
    }

    if (request.kind === 'MULTI_ZONE_SUMMARY') {
      const auditZoneIds = request.assignmentGroupId
        ? await this.repository.resolveGroupAuditZones(
            tx,
            request.unitId,
            request.assignmentGroupId,
            request.selectedZoneIds,
          )
        : await this.repository.resolveLatestAuditZones(
            tx,
            request.unitId,
            request.selectedZoneIds,
          );
      if (auditZoneIds.length === 0) {
        throw AppError.validation('None of the selected Zones has a completed audit', [
          { field: 'selectedZoneIds', message: 'No completed audit in any selected Zone' },
        ]);
      }
      return { unitId: request.unitId, auditId: null, auditZoneId: null, auditZoneIds };
    }

    const [zone] = await this.repository.readZones(tx, [request.auditZoneId]);
    if (!zone) throw AppError.notFound('No such audit Zone');

    // §10.2: "validate: audit COMPLETED or later". A report of work still in progress
    // would be a document asserting a score that is still moving.
    const status = await this.repository.readAuditStatus(tx, zone.auditId);
    if (!status || !isAuditCompleted(status)) {
      throw AppError.conflict(
        'CONFLICT',
        'This audit is not completed. A report is generated from a finished audit.',
      );
    }

    return {
      unitId: zone.unitId,
      auditId: zone.auditId,
      auditZoneId: zone.auditZoneId,
      auditZoneIds: [zone.auditZoneId],
    };
  }

  /**
   * R-75: what a summary of summaries compares, every one of it, or a refusal naming what
   * does not count — never a trend quietly missing a point the Super Admin chose.
   */
  private async resolveTrend(
    tx: Transaction,
    request: Extract<GenerateReportRequest, { kind: 'TREND_SUMMARY' }>,
  ) {
    const base = { unitId: request.unitId, auditId: null, auditZoneId: null };

    if (request.selectedSnapshotIds) {
      const chosen = [...new Set(request.selectedSnapshotIds)];
      const found = await this.repository.readIssuedSummaries(tx, request.unitId, chosen);
      if (found.length !== chosen.length) {
        const missing = chosen.length - found.length;
        throw AppError.validation(
          `${missing} of the chosen reports ${missing === 1 ? 'is' : 'are'} not an issued Summary report of this Unit`,
          [{ field: 'selectedSnapshotIds', message: 'Choose issued Summary reports of this Unit' }],
        );
      }
      return { ...base, auditZoneIds: [], snapshotIds: chosen };
    }

    const chosen = [...new Set(request.selectedAuditZoneIds ?? [])];
    const found = await this.repository.resolveTrendAuditZones(tx, request.unitId, chosen);
    const refuse = (message: string) =>
      AppError.validation(message, [{ field: 'selectedAuditZoneIds', message }]);
    if (found.length !== chosen.length) {
      throw refuse('Choose finished audits of a Zone in this Unit');
    }
    if (found.some((row) => row.auditType === 'WALK_BY')) {
      throw refuse('A walk-by has no score to compare; leave it out');
    }
    // Audits of one Zone compare Zone by Zone; audits of several, audit by audit (Cross and
    // External alike) across the Unit.
    return { ...base, auditZoneIds: chosen, unitWide: new Set(found.map((row) => row.zoneId)).size > 1 };
  }

  /** Reads everything the document prints, at one instant, and mints its links. */
  private async freeze(
    tx: Transaction,
    scope: ScopeContext,
    target: {
      kind: ReportKind;
      snapshotId: string;
      version: number;
      unitId: string;
      auditId: string | null;
      auditZoneIds: string[];
      snapshotIds?: string[];
      unitWide?: boolean;
      /** R-96: the audit date to print, when it is not the real one. */
      reportDate?: string;
      /** False for a preview: a preview must not be a way to issue live links. */
      mintTokens?: boolean;
    },
  ): Promise<{ payload: ReportPayload; tokens: MintedTokens | null }> {
    const unit = await this.repository.readUnit(tx, target.unitId);
    if (!unit) throw AppError.notFound('No such Unit');

    // R-75: scores only — no Zone page, no photograph, no link to mint.
    if (target.kind === 'TREND_SUMMARY') {
      const generatedByName = await this.repository.readUserName(tx, scope.actor.userId);
      let trend;
      let auditorNames: string[];
      if (target.snapshotIds?.length) {
        const summaries = await this.repository.readIssuedSummaries(tx, target.unitId, target.snapshotIds);
        trend = unitTrend(summaries);
        auditorNames = summaries.flatMap((summary) => summary.auditorNames ?? []);
      } else {
        const [zones, sectionScores] = await Promise.all([
          this.repository.readZones(tx, target.auditZoneIds),
          this.repository.readSectionScores(tx, target.auditZoneIds),
        ]);
        trend = target.unitWide ? auditTrend(zones, sectionScores) : zoneTrend(zones, sectionScores);
        auditorNames = zones.map((zone) => zone.auditorName);
      }
      const payload = freezeTrendPayload({
        snapshotId: target.snapshotId,
        version: target.version,
        generatedAt: new Date(),
        generatedByName,
        unit,
        trend,
        auditorNames,
      });
      return { payload, tokens: null };
    }

    const [zones, sectionScores, responses, photos, actions, generatedByName, auditeePhotoKeys] = await Promise.all([
      this.repository.readZones(tx, target.auditZoneIds),
      this.repository.readSectionScores(tx, target.auditZoneIds),
      this.repository.readResponses(tx, target.auditZoneIds),
      this.repository.readPhotos(tx, target.auditZoneIds),
      this.repository.readCorrectiveActions(tx, target.auditZoneIds),
      this.repository.readUserName(tx, scope.actor.userId),
      this.repository.readAuditeePhotoKeys(tx, target.auditZoneIds),
    ]);

    const selfieObjectKey =
      target.kind === 'MULTI_ZONE_SUMMARY' || !target.auditId
        ? null
        : await this.repository.readSelfieKey(tx, target.auditId);

    // A Zone report's audits for its month chart, and of them its last six scores — this
    // audit and five before it. A summary has none.
    const monthHistory =
      target.kind === 'MULTI_ZONE_SUMMARY' || !target.auditZoneIds[0]
        ? []
        : await this.repository.readZoneHistory(tx, target.auditZoneIds[0], ZONE_MONTH_CHART_AUDITS);
    const history = monthHistory.slice(0, ZONE_HISTORY_LENGTH);
    const historyIds = history.map((point) => point.auditZoneId);
    const [historySections, historySectionNcs] = await Promise.all([
      this.repository.readSectionScores(tx, historyIds),
      this.repository.readNcCountsBySection(tx, historyIds),
    ]);

    // A summary's end pages: each Zone's last six scores with their NCs, and the Unit's
    // score month by month. Frozen once, here, like the rest.
    const generatedAt = new Date();
    const summary =
      target.kind === 'MULTI_ZONE_SUMMARY' ? await this.readSummaryHistory(tx, target) : null;

    // A verified finding needs no button: the right half of its row already carries the
    // outcome. Minting a link for it would put a live door on a closed item.
    const tokens =
      target.mintTokens === false
        ? null
        : this.tokens.prepareForSnapshot({
            snapshotId: target.snapshotId,
            unitId: target.unitId,
            createdByUserId: scope.actor.userId,
            actions: actions
              .filter((action) => action.status !== 'VERIFIED')
              .map((action) => ({
                id: action.id,
                assignedZoneLeaderUserId: action.assignedZoneLeaderUserId,
              })),
          });

    const payload = freezePayload({
      kind: target.kind,
      snapshotId: target.snapshotId,
      version: target.version,
      // Frozen here, once. The renderer never calls `new Date()`, which is half of what
      // makes the same payload produce the same bytes.
      generatedAt,
      generatedByName,
      unit,
      zones,
      sectionScores,
      responses,
      photos,
      actions,
      selfieObjectKey,
      auditeePhotoKeys,
      history,
      monthHistory,
      historySections,
      historySectionNcs,
      ...summary,
      actionUrls: tokens?.urls ?? new Map<string, string>(),
      reportDate: target.reportDate,
    });

    return { payload, tokens };
  }

  private async readSummaryHistory(
    tx: Transaction,
    target: { unitId: string; auditZoneIds: string[] },
  ) {
    const [histories, unitScores] = await Promise.all([
      Promise.all(
        target.auditZoneIds.map(
          async (id) => [id, await this.repository.readZoneHistory(tx, id, ZONE_HISTORY_LENGTH)] as const,
        ),
      ),
      this.repository.readUnitScores(tx, target.unitId, AUDITS_BEGAN_AT),
    ]);
    const ids = new Set([...target.auditZoneIds, ...histories.flatMap(([, rows]) => rows.map((row) => row.auditZoneId))]);
    const ncCounts = await this.repository.readNcCounts(tx, [...ids]);
    return { summaryHistory: new Map(histories), ncCounts, unitScores };
  }

  /**
   * `POST /reports/preview` — HTML for template iteration, **no PDF and no snapshot**.
   *
   * It runs the same freeze as `generate` and then rolls the transaction back, so what a
   * designer looks at is the real payload rather than a second, simpler code path that
   * could agree with the renderer today and not tomorrow. No token is minted: a preview
   * that handed out live links would be a way to issue links without issuing a report.
   */
  async preview(scope: ScopeContext, request: GenerateReportRequest): Promise<ReportPayload> {
    const snapshotId = uuidv7();
    const reportDate = reportDateOf(request);
    let frozen: ReportPayload | null = null;

    try {
      await this.repository.inTransaction(scope, async (tx) => {
        const target = await this.resolveTarget(tx, request);
        const { payload } = await this.freeze(tx, scope, {
          ...target,
          kind: request.kind,
          snapshotId,
          version: 0,
          reportDate,
          mintTokens: false,
        });
        frozen = payload;
        // Nothing was written — no snapshot, no token — but the freeze read under a
        // transaction, and rolling it back keeps "a preview writes nothing" literally
        // true rather than true by inspection. Drizzle signals the rollback by throwing,
        // which is why the payload is carried out in a variable rather than returned.
        await tx.rollback();
      });
    } catch (error) {
      if (!frozen) throw error;
    }

    if (!frozen) throw AppError.internal('Preview produced no payload');
    return frozen;
  }

  // ---------------------------------------------------------------------------- reads

  async get(scope: ScopeContext, snapshotId: string): Promise<ReportSnapshot> {
    return toContract(await this.mustFind(scope, snapshotId));
  }

  async list(scope: ScopeContext, query: ListReportsQuery): Promise<Page<ReportSnapshot>> {
    const rows = await this.repository.list(scope, query);
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    return { data: page.map(toContract), nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
  }

  /** The PDF itself never transits the API: a short-TTL presigned GET, minted after scope. */
  async downloadUrl(scope: ScopeContext, snapshotId: string): Promise<ReportDownloadUrl> {
    const snapshot = await this.mustFind(scope, snapshotId);
    if (snapshot.status !== 'READY' || !snapshot.pdfObjectKey) {
      throw AppError.conflict(
        'CONFLICT',
        snapshot.status === 'FAILED'
          ? `This report failed to render: ${snapshot.failedReason ?? 'unknown reason'}`
          : snapshot.status === 'CANCELLED'
            ? 'This report was cancelled before it rendered.'
            : snapshot.status === 'REMOVED'
              ? 'This report was deleted.'
              : 'This report is still rendering. It will be ready shortly.',
      );
    }

    const download = await this.storage.presignGet(snapshot.pdfObjectKey, {
      expiresInSeconds: this.config.REPORT_GET_URL_TTL_SECONDS,
    });
    return {
      url: download.url,
      expiresIn: download.expiresIn,
      checksumSha256: snapshot.pdfChecksumSha256,
      fileName: reportFileName(snapshot.payload),
    };
  }

  /** The frozen payload, for the on-screen preview and for the renderer. */
  async payload(scope: ScopeContext, snapshotId: string): Promise<ReportPayload> {
    return (await this.mustFind(scope, snapshotId)).payload;
  }

  // ----------------------------------------------------------------- cancel and remove

  /**
   * `POST /reports/{snapshotId}/cancel` — stop a report that has not rendered yet.
   *
   * A queued job is not pulled from pg-boss: the worker reads the row before it starts and
   * skips a CANCELLED snapshot, and one cancelled mid-render throws its PDF away rather than
   * storing it. Cancelling twice is not an error — the second press finds what it asked for.
   */
  async cancel(scope: ScopeContext, snapshotId: string): Promise<ReportSnapshot> {
    const snapshot = await this.mustFind(scope, snapshotId);
    if (snapshot.status === 'CANCELLED') return toContract(snapshot);

    const moved = await this.repository.markStatus(scope, snapshotId, IN_FLIGHT, {
      status: 'CANCELLED',
      withdrawnAt: new Date(),
      withdrawnByUserId: scope.actor.userId,
    });
    if (!moved) {
      const now = await this.mustFind(scope, snapshotId);
      if (now.status === 'CANCELLED') return toContract(now);
      throw AppError.conflict(
        'CONFLICT',
        now.status === 'READY' || now.status === 'FAILED'
          ? 'This report has already finished rendering. Delete it instead.'
          : 'This report was deleted.',
      );
    }

    await this.auditLog.record({
      action: 'report.cancelled',
      resourceType: 'report',
      resourceId: snapshotId,
      unitId: snapshot.unitId,
      before: { status: snapshot.status },
      after: { status: 'CANCELLED' },
    });
    return toContract(await this.mustFind(scope, snapshotId));
  }

  /**
   * `POST /reports/{snapshotId}/remove` — take a rendered or failed report out of
   * circulation and delete its PDF (0035, the RS-1 carve-out).
   *
   * The row stays, with its payload and checksum, as the record that it was issued; lists
   * stop showing it and the download route refuses it. The row moves first and the object
   * goes second: a PDF left behind by a failed delete is garbage, while a READY row pointing
   * at a deleted PDF would be a download that 404s.
   */
  async remove(scope: ScopeContext, snapshotId: string): Promise<ReportSnapshot> {
    const snapshot = await this.mustFind(scope, snapshotId);
    if (snapshot.status === 'REMOVED') return toContract(snapshot);

    const moved = await this.repository.markStatus(scope, snapshotId, ['READY', 'FAILED'], {
      status: 'REMOVED',
      pdfObjectKey: null,
      withdrawnAt: new Date(),
      withdrawnByUserId: scope.actor.userId,
    });
    if (!moved) {
      const now = await this.mustFind(scope, snapshotId);
      if (now.status === 'REMOVED') return toContract(now);
      throw AppError.conflict(
        'CONFLICT',
        now.status === 'CANCELLED'
          ? 'This report was cancelled before it rendered.'
          : 'This report is still in the queue. Cancel it instead.',
      );
    }

    if (snapshot.pdfObjectKey) {
      try {
        await this.storage.delete(snapshot.pdfObjectKey);
      } catch (error) {
        this.logger.warn(
          `report ${snapshotId} removed, but its PDF ${snapshot.pdfObjectKey} could not be ` +
            `deleted from storage: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    await this.auditLog.record({
      action: 'report.removed',
      resourceType: 'report',
      resourceId: snapshotId,
      unitId: snapshot.unitId,
      before: { status: snapshot.status, version: snapshot.version },
      after: { status: 'REMOVED' },
    });
    return toContract(await this.mustFind(scope, snapshotId));
  }

  // ------------------------------------------------------------- the worker's callbacks

  async markRendering(scope: ScopeContext, snapshotId: string): Promise<boolean> {
    return this.repository.markStatus(scope, snapshotId, RETRYABLE, {
      status: 'RENDERING',
    });
  }

  async markReady(
    scope: ScopeContext,
    snapshot: ReportSnapshotRow,
    result: { objectKey: string; checksumSha256: string; pageCount: number | null },
  ): Promise<'READY' | 'CANCELLED'> {
    const moved = await this.repository.markStatus(scope, snapshot.id, RETRYABLE, {
      status: 'READY',
      pdfObjectKey: result.objectKey,
      pdfChecksumSha256: result.checksumSha256,
      pageCount: result.pageCount,
      renderedAt: new Date(),
    });

    // A write-back that moved nothing is not a rendered report, however well the render
    // itself went: the PDF is in storage and no row points at it. Silently returning here
    // is what left a retried snapshot FAILED next to its own finished document. The one
    // expected case is a Super Admin cancelling while it rendered; the worker then throws
    // the PDF away.
    if (!moved) {
      const now = await this.mustFind(scope, snapshot.id);
      if (now.status === 'CANCELLED') return 'CANCELLED';
      throw new Error(
        `report.render ${snapshot.id}: the PDF was stored but the snapshot did not leave ` +
          `its status behind, so nothing points at it`,
      );
    }

    // The event rides its own transaction: the render already committed, and a failure to
    // tell people about a finished report must not un-finish it.
    await this.repository.inTransaction(scope, async (tx) => {
      await this.events.emit(tx, {
        type: 'REPORT_GENERATED',
        actorUserId: snapshot.generatedByUserId,
        unitId: snapshot.unitId,
        resourceType: 'report',
        resourceId: snapshot.id,
        data: {
          kind: snapshot.kind,
          kindLabel: KIND_LABEL[snapshot.kind],
          version: snapshot.version,
          zoneCode: snapshot.payload.zones[0]?.zoneCode ?? null,
          zoneName: snapshot.payload.zones[0]?.zoneName ?? null,
        },
      });
    });
    return 'READY';
  }

  async markFailed(scope: ScopeContext, snapshotId: string, reason: string): Promise<void> {
    await this.repository.markStatus(scope, snapshotId, RETRYABLE, {
      status: 'FAILED',
      failedReason: reason.slice(0, 2000),
    });
    this.logger.error(`report ${snapshotId} failed to render: ${reason}`);
  }

  async findForWorker(scope: ScopeContext, snapshotId: string): Promise<ReportSnapshotRow> {
    return this.mustFind(scope, snapshotId);
  }

  private async mustFind(scope: ScopeContext, snapshotId: string): Promise<ReportSnapshotRow> {
    const row = await this.repository.findById(scope, snapshotId);
    if (!row) throw AppError.notFound('No such report');
    return row;
  }
}

/**
 * What a summary is a summary *of*, as the snapshot stores it: audited Zones when they were
 * chosen one by one, otherwise Zones. The other column is null, so a regeneration takes the
 * same path the original did.
 */
function chosenSelection(request: GenerateReportRequest): {
  selectedZoneIds: string[] | null;
  selectedAuditZoneIds: string[] | null;
  selectedSnapshotIds: string[] | null;
} {
  if (request.kind === 'TREND_SUMMARY') {
    return {
      selectedZoneIds: null,
      selectedAuditZoneIds: request.selectedAuditZoneIds ?? null,
      selectedSnapshotIds: request.selectedSnapshotIds ?? null,
    };
  }
  if (request.kind !== 'MULTI_ZONE_SUMMARY') {
    return { selectedZoneIds: null, selectedAuditZoneIds: null, selectedSnapshotIds: null };
  }
  return request.selectedAuditZoneIds
    ? { selectedZoneIds: null, selectedAuditZoneIds: request.selectedAuditZoneIds, selectedSnapshotIds: null }
    : { selectedZoneIds: request.selectedZoneIds, selectedAuditZoneIds: null, selectedSnapshotIds: null };
}

/**
 * Whether an in-flight snapshot is the report `request` asks for. Selections compare as
 * sets: ticking Zones in a different order is still the same summary.
 */
function sameSelection(row: ReportSnapshotRow, request: GenerateReportRequest): boolean {
  if (row.kind !== request.kind) return false;
  // R-96: the same report under another date is another document.
  if (row.payload.reportDate !== ('reportDate' in request ? request.reportDate : undefined)) return false;
  if ('auditZoneId' in request) return row.auditZoneId === request.auditZoneId;
  const chosen = chosenSelection(request);
  const group = request.kind === 'MULTI_ZONE_SUMMARY' ? (request.assignmentGroupId ?? null) : null;
  return (
    row.unitId === request.unitId &&
    (row.assignmentGroupId ?? null) === group &&
    sameSet(row.selectedAuditZoneIds, chosen.selectedAuditZoneIds) &&
    sameSet(row.selectedZoneIds, chosen.selectedZoneIds) &&
    sameSet(row.selectedSnapshotIds, chosen.selectedSnapshotIds)
  );
}

function refuseReportDate(message: string): AppError {
  return AppError.validation(message, [{ field: 'reportDate', message }]);
}

/** R-96: the audit date the request asks to print. An audit not yet done cannot be reported. */
function reportDateOf(request: GenerateReportRequest): string | undefined {
  const reportDate = 'reportDate' in request ? request.reportDate : undefined;
  if (reportDate && reportDate > istDateKey(new Date())!) {
    throw refuseReportDate('The date on the report cannot be after today');
  }
  return reportDate;
}

/** R-96: the Activity log keeps the printed date beside the real ones. */
function reportDateRecord(payload: ReportPayload) {
  return payload.reportDate
    ? { reportDate: payload.reportDate, actualAuditDateRange: payload.actualAuditDateRange ?? null }
    : {};
}

function sameSet(a: readonly string[] | null, b: readonly string[] | null): boolean {
  if (a === null || b === null) return a === b;
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((id) => right.has(id));
}

/** `report/{unit_id}/{snapshot_id}/v{n}.pdf` (§10.2). Stable, so a re-upload overwrites. */
export function reportObjectKey(unitId: string, snapshotId: string, version: number): string {
  return `report/${unitId}/${snapshotId}/v${version}.pdf`;
}

export function toContract(row: ReportSnapshotRow): ReportSnapshot {
  return {
    id: row.id,
    kind: row.kind,
    version: row.version,
    supersedesSnapshotId: row.supersedesSnapshotId,
    unitId: row.unitId,
    auditId: row.auditId,
    auditZoneId: row.auditZoneId,
    selectedZoneIds: row.selectedZoneIds,
    selectedAuditZoneIds: row.selectedAuditZoneIds,
    selectedSnapshotIds: row.selectedSnapshotIds,
    assignmentGroupId: row.assignmentGroupId,
    payloadSchemaVersion: row.payloadSchemaVersion,
    templateVersion: row.templateVersion,
    status: row.status,
    pdfObjectKey: row.pdfObjectKey,
    pdfChecksumSha256: row.pdfChecksumSha256,
    pageCount: row.pageCount,
    generatedByUserId: row.generatedByUserId,
    generatedByName: row.generatedByName,
    generatedAt: row.generatedAt.toISOString(),
    renderedAt: row.renderedAt?.toISOString() ?? null,
    failedReason: row.failedReason,
    withdrawnAt: row.withdrawnAt?.toISOString() ?? null,
    subject: reportSubject(row.payload),
  };
}
