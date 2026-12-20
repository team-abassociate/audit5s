import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, notInArray, sql, type SQL } from 'drizzle-orm';
import {
  auditAssignments,
  audits,
  auditZones,
  auditZoneSectionScores,
  checklistQuestions,
  checklistVersions,
  correctiveActions,
  correctiveActionSubmissions,
  evidence,
  questionResponses,
  reportSnapshots,
  units,
  users,
  type Database,
  type Transaction,
} from '@audit5s/db';
import type {
  AuditStatus,
  ListReportsQuery,
  ReportKind,
  ReportPayload,
  ReportStatus,
  Role,
} from '@audit5s/contracts';
import { COMPLETED_AUDIT_STATUSES, type ScopeContext } from '@audit5s/domain';
import { BaseRepository } from '../../common/repository/base.repository';
import { ScopeResolverRegistry } from '../../common/auth/resolvers';
import { DATABASE } from '../../infrastructure/database/database.module';
import { setActorContext } from '../users/users.repository';

/**
 * Report snapshots, and the reads that freeze a payload (§5.8, §10.2).
 *
 * The freeze is **one read transaction** by design. A payload assembled over several
 * connections could catch a Zone mid-rename or an action mid-verification and produce a
 * document that describes a state the system was never in — which is the one failure a
 * frozen payload exists to rule out.
 *
 * Every read here is scoped on `report:generate`, which PART 6 grants to `SUPER_ADMIN`
 * alone at `organization`. The predicate is still constructed and still applied (AZ-4):
 * `organization` is the predicate `TRUE`, not a branch that skips the predicate.
 */
const snapshotScopeColumns = { unitId: reportSnapshots.unitId };

export type ReportSnapshotRow = typeof reportSnapshots.$inferSelect & { generatedByName: string };

export interface FrozenZoneSource {
  auditZoneId: string;
  auditId: string;
  auditType: (typeof audits.auditType)['_']['data'];
  zoneCode: string;
  zoneName: string;
  zoneDescription: string | null;
  zoneLeaderName: string | null;
  auditeeName: string | null;
  departmentName: string | null;
  checklistVersionNo: number | null;
  zoneRemark: string | null;
  previousNcsAnswer: string | null;
  completedAt: Date | null;
  auditStartedAt: Date | null;
  auditCompletedAt: Date | null;
  auditorName: string;
  auditorLoginId: string;
  applicableQuestions: number;
  naQuestions: number;
  rawScore: number;
  maxScore: number;
  scorePercentage: string | null;
  unitId: string;
}

@Injectable()
export class ReportsRepository extends BaseRepository {
  constructor(@Inject(DATABASE) db: Database, resolvers: ScopeResolverRegistry) {
    super(db, resolvers);
  }

  /**
   * Runs `work` in one transaction with the actor context set.
   *
   * Exposed because the freeze is a sequence of reads that must see one instant, and
   * because `generate` inserts the snapshot and enqueues the render job on that same
   * transaction (R-2) — a job for a snapshot whose insert rolled back must not exist.
   */
  async inTransaction<T>(scope: ScopeContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await setActorContext(tx, scope.actor.userId, scope.actor.role);
      return work(tx);
    });
  }

  // ---------------------------------------------------------------- snapshot records

  async findById(scope: ScopeContext, snapshotId: string): Promise<ReportSnapshotRow | null> {
    return this.inTransaction(scope, async (tx) => {
      const [row] = await this.selectSnapshots(tx)
        .where(and(eq(reportSnapshots.id, snapshotId), this.scoped(scope, snapshotScopeColumns)))
        .limit(1);
      return row ?? null;
    });
  }

  /**
   * §8.9's version history, newest first. A CANCELLED or REMOVED report is left out: it was
   * withdrawn so that it stops appearing, and its row stays only as the record (0035).
   */
  async list(scope: ScopeContext, query: ListReportsQuery): Promise<ReportSnapshotRow[]> {
    return this.inTransaction(scope, async (tx) => {
      const filters: Array<SQL | undefined> = [
        query.auditId ? eq(reportSnapshots.auditId, query.auditId) : undefined,
        query.auditZoneId ? eq(reportSnapshots.auditZoneId, query.auditZoneId) : undefined,
        query.unitId ? eq(reportSnapshots.unitId, query.unitId) : undefined,
        query.kind ? eq(reportSnapshots.kind, query.kind) : undefined,
        query.cursor ? sql`${reportSnapshots.id} < ${query.cursor}` : undefined,
        notInArray(reportSnapshots.status, ['CANCELLED', 'REMOVED']),
      ];
      return this.selectSnapshots(tx)
        .where(this.scoped(scope, snapshotScopeColumns, ...filters))
        .orderBy(desc(reportSnapshots.generatedAt), desc(reportSnapshots.id))
        .limit(query.limit + 1);
    });
  }

  /**
   * The next version for a target, and the row it supersedes.
   *
   * **The version sequence belongs to the target, not to the kind.** §10.5's chain is
   * explicit about it:
   *
   *     audit_zone X
   *      ├── ReportSnapshot v1  INITIAL_ZONE         [immutable]
   *      ├── ReportSnapshot v2  AFTER_EVIDENCE_ZONE  supersedes v1
   *      └── ReportSnapshot v3  AFTER_EVIDENCE_ZONE  supersedes v2
   *
   * An after-evidence report of a Zone is **v2 of that Zone's report**, not v1 of a
   * separate after-evidence series — which is what an external body reading "version 2"
   * expects, and what makes `supersedes_snapshot_id` a chain rather than two chains that
   * happen to share a Zone. §5.8's `UNIQUE(audit_zone_id, kind, version)` still holds; it
   * is simply wider than the sequence needs.
   *
   * Read inside the caller's transaction so the answer and the insert that uses it are one
   * act. That unique index is what makes it safe under a real race: two Super Admins
   * pressing Generate at the same moment produce one v2 and one 409, not two rows both
   * calling themselves v2.
   */
  async nextVersion(
    tx: Transaction,
    target: { auditZoneId: string | null; unitId: string; kind: ReportKind },
  ): Promise<{ version: number; supersedesSnapshotId: string | null }> {
    const [previous] = await tx
      .select({ id: reportSnapshots.id, version: reportSnapshots.version })
      .from(reportSnapshots)
      .where(
        target.auditZoneId
          ? eq(reportSnapshots.auditZoneId, target.auditZoneId)
          : and(
              eq(reportSnapshots.unitId, target.unitId),
              eq(reportSnapshots.kind, target.kind),
              isNull(reportSnapshots.auditZoneId),
            ),
      )
      .orderBy(desc(reportSnapshots.version))
      .limit(1);

    return {
      version: (previous?.version ?? 0) + 1,
      supersedesSnapshotId: previous?.id ?? null,
    };
  }

  /**
   * Serialises every Generate for one target until the transaction ends, so two presses of
   * the same button cannot both find nothing in flight and both queue a render. A zone
   * report's target is its audit Zone; a summary's is its Unit.
   */
  async lockTarget(tx: Transaction, target: string): Promise<void> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`report:${target}`}))`);
  }

  /** Reports of a target still QUEUED or RENDERING — a second Generate joins one of these. */
  async findInFlight(
    tx: Transaction,
    scope: ScopeContext,
    target: { auditZoneId: string | null; unitId: string; kind: ReportKind },
  ): Promise<ReportSnapshotRow[]> {
    return this.selectSnapshots(tx).where(
      this.scoped(
        scope,
        snapshotScopeColumns,
        target.auditZoneId
          ? eq(reportSnapshots.auditZoneId, target.auditZoneId)
          : and(eq(reportSnapshots.unitId, target.unitId), isNull(reportSnapshots.auditZoneId)),
        eq(reportSnapshots.kind, target.kind),
        inArray(reportSnapshots.status, ['QUEUED', 'RENDERING']),
      ),
    );
  }

  async insertSnapshot(
    tx: Transaction,
    row: typeof reportSnapshots.$inferInsert,
  ): Promise<void> {
    await tx.insert(reportSnapshots).values(row);
  }

  /**
   * The worker's write-back. Guarded on the status it expects, so a job delivered twice
   * (pg-boss makes no at-most-once promise) cannot move a READY snapshot at all — RS-1's
   * trigger would refuse it anyway, and this turns that into a no-op rather than an error.
   *
   * Also the Super Admin's cancel and remove, guarded the same way.
   *
   * Returns whether a row actually moved. A caller that treats `false` as success is
   * claiming a render that no row records, so the callers in `ReportsService` do not.
   */
  async markStatus(
    scope: ScopeContext,
    snapshotId: string,
    from: readonly ReportStatus[],
    patch: Partial<typeof reportSnapshots.$inferInsert>,
  ): Promise<boolean> {
    return this.inTransaction(scope, async (tx) => {
      const updated = await tx
        .update(reportSnapshots)
        .set(patch)
        .where(and(eq(reportSnapshots.id, snapshotId), inArray(reportSnapshots.status, [...from])))
        .returning({ id: reportSnapshots.id });
      return updated.length > 0;
    });
  }

  // --------------------------------------------------------------- the freeze reads

  async readUnit(tx: Transaction, unitId: string) {
    const [row] = await tx
      .select({
        id: units.id,
        name: units.name,
        address: units.address,
        city: units.city,
        state: units.state,
      })
      .from(units)
      .where(eq(units.id, unitId))
      .limit(1);
    return row ?? null;
  }

  /**
   * The Zones of a report, with their snapshots and totals.
   *
   * Everything a page prints about a Zone comes from the `audit_zone` snapshot columns
   * (D6), never from `zone`: renaming a Zone in March must not alter the report issued in
   * January, and the only way to guarantee that is never to read the live row here.
   */
  async readZones(tx: Transaction, auditZoneIds: readonly string[]): Promise<FrozenZoneSource[]> {
    if (auditZoneIds.length === 0) return [];
    return tx
      .select({
        auditZoneId: auditZones.id,
        auditId: auditZones.auditId,
        auditType: audits.auditType,
        zoneCode: auditZones.zoneCodeSnapshot,
        zoneName: auditZones.zoneNameSnapshot,
        zoneDescription: auditZones.zoneDescriptionSnapshot,
        zoneLeaderName: auditZones.zoneLeaderNameSnapshot,
        auditeeName: auditZones.auditeeName,
        departmentName: auditZones.checklistTemplateNameSnapshot,
        checklistVersionNo: checklistVersions.versionNumber,
        zoneRemark: auditZones.zoneRemark,
        previousNcsAnswer: auditZones.previousNcsAnswer,
        completedAt: auditZones.completedAt,
        auditStartedAt: audits.startedAt,
        auditCompletedAt: audits.completedAt,
        auditorName: users.fullName,
        // An auditor has signed in, so has a login ID; R-65's waiting accounts conduct nothing.
        auditorLoginId: sql<string>`coalesce(${users.loginId}, '')`,
        applicableQuestions: auditZones.applicableQuestions,
        naQuestions: auditZones.naQuestions,
        rawScore: auditZones.rawScore,
        maxScore: auditZones.maxScore,
        scorePercentage: auditZones.scorePercentage,
        unitId: audits.unitId,
      })
      .from(auditZones)
      .innerJoin(audits, eq(audits.id, auditZones.auditId))
      .innerJoin(users, eq(users.id, audits.auditorUserId))
      .leftJoin(checklistVersions, eq(checklistVersions.id, auditZones.checklistVersionId))
      .where(inArray(auditZones.id, [...auditZoneIds]))
      .orderBy(asc(auditZones.zoneCodeSnapshot), asc(auditZones.id));
  }

  async readSectionScores(tx: Transaction, auditZoneIds: readonly string[]) {
    if (auditZoneIds.length === 0) return [];
    return tx
      .select({
        auditZoneId: auditZoneSectionScores.auditZoneId,
        section: auditZoneSectionScores.section,
        applicable: auditZoneSectionScores.applicableQuestions,
        na: auditZoneSectionScores.naQuestions,
        raw: auditZoneSectionScores.rawScore,
        max: auditZoneSectionScores.maxScore,
        pct: auditZoneSectionScores.scorePercentage,
      })
      .from(auditZoneSectionScores)
      .where(inArray(auditZoneSectionScores.auditZoneId, [...auditZoneIds]));
  }

  /** All fifty, in section order, with the optional per-question remark §4.1 adds. */
  async readResponses(tx: Transaction, auditZoneIds: readonly string[]) {
    if (auditZoneIds.length === 0) return [];
    return tx
      .select({
        auditZoneId: questionResponses.auditZoneId,
        globalOrder: questionResponses.globalOrder,
        section: questionResponses.section,
        text: checklistQuestions.text,
        value: questionResponses.value,
        marks: questionResponses.numericScore,
        remark: questionResponses.remark,
      })
      .from(questionResponses)
      .innerJoin(checklistQuestions, eq(checklistQuestions.id, questionResponses.checklistQuestionId))
      .where(inArray(questionResponses.auditZoneId, [...auditZoneIds]))
      .orderBy(asc(questionResponses.auditZoneId), asc(questionResponses.globalOrder));
  }

  /**
   * The photographs of a Zone: GOOD and NONCONFORMITY, never NEUTRAL.
   *
   * Soft-deleted rows are excluded (E-4) — a photo withdrawn before completion is not part
   * of the record. Redacted ones are **not**: R-5's whole point is that the row survives
   * and the report says plainly that a photo was present and was removed.
   */
  async readPhotos(tx: Transaction, auditZoneIds: readonly string[]) {
    if (auditZoneIds.length === 0) return [];
    return tx
      .select({
        id: evidence.id,
        kind: evidence.kind,
        auditZoneId: evidence.auditZoneId,
        objectKey: evidence.objectKey,
        redactedAt: evidence.redactedAt,
        classification: evidence.classification,
        remark: evidence.remark,
        capturedAt: evidence.capturedAt,
        isSummaryFlagged: evidence.isSummaryFlagged,
        scoreAtCapture: evidence.scoreAtCapture,
        questionGlobalOrder: questionResponses.globalOrder,
        questionText: checklistQuestions.text,
        section: questionResponses.section,
      })
      .from(evidence)
      .leftJoin(questionResponses, eq(questionResponses.id, evidence.questionResponseId))
      .leftJoin(checklistQuestions, eq(checklistQuestions.id, questionResponses.checklistQuestionId))
      .where(
        and(
          inArray(evidence.auditZoneId, [...auditZoneIds]),
          inArray(evidence.classification, ['GOOD', 'NONCONFORMITY']),
          // R-91: a summary photo linked to no question prints beside the others.
          inArray(evidence.kind, ['QUESTION_EVIDENCE', 'WALK_BY_PHOTO', 'SUMMARY_PHOTO']),
          isNull(evidence.deletedAt),
        ),
      )
      .orderBy(asc(evidence.auditZoneId), asc(questionResponses.globalOrder), asc(evidence.id));
  }

  /** §10.2's first validation: "audit COMPLETED or later". */
  async readAuditStatus(tx: Transaction, auditId: string): Promise<AuditStatus | null> {
    const [row] = await tx
      .select({ status: audits.status })
      .from(audits)
      .where(eq(audits.id, auditId))
      .limit(1);
    return row?.status ?? null;
  }

  /**
   * R-72: each Zone's auditee photo, the latest one kept, beside the auditor's selfie. A
   * redacted one is left out, as the selfie is.
   */
  async readAuditeePhotoKeys(tx: Transaction, auditZoneIds: readonly string[]): Promise<Map<string, string>> {
    if (auditZoneIds.length === 0) return new Map();
    const rows = await tx
      .select({ auditZoneId: evidence.auditZoneId, objectKey: evidence.objectKey })
      .from(evidence)
      .where(
        and(
          inArray(evidence.auditZoneId, [...auditZoneIds]),
          eq(evidence.kind, 'AUDITEE_PHOTO'),
          isNull(evidence.deletedAt),
          isNull(evidence.redactedAt),
        ),
      )
      .orderBy(asc(evidence.capturedAt));
    return new Map(rows.flatMap((row) => (row.auditZoneId && row.objectKey ? [[row.auditZoneId, row.objectKey] as const] : [])));
  }

  /**
   * A Zone report's trend: this audited Zone and the scored, finished audits of the same
   * Zone before it, newest first, `limit` in all. The same Zone means the same name (R-83),
   * not the same record: an import can move a number onto another department. The scores are
   * the audit Zone's own stored totals. A walk-by has no score and is left out.
   */
  async readZoneHistory(tx: Transaction, auditZoneId: string, limit: number) {
    const auditDate = sql<Date>`coalesce(${audits.completedAt}, ${auditZones.completedAt})`.mapWith(
      audits.completedAt,
    );
    return tx
      .select({
        auditZoneId: auditZones.id,
        auditDate,
        rawScore: auditZones.rawScore,
        maxScore: auditZones.maxScore,
        scorePercentage: auditZones.scorePercentage,
      })
      .from(auditZones)
      .innerJoin(audits, eq(audits.id, auditZones.auditId))
      .where(
        and(
          sql`app_zone_name_key(${auditZones.zoneNameSnapshot}) = (
            SELECT app_zone_name_key(zone_name_snapshot) FROM audit_zone WHERE id = ${auditZoneId})`,
          sql`app_comparison_zone(${auditZones.id}) IS NOT DISTINCT FROM app_comparison_zone(${auditZoneId})`,
          sql`${audits.unitId} = (SELECT a.unit_id FROM audit_zone az JOIN audit a ON a.id = az.audit_id WHERE az.id = ${auditZoneId})`,
          eq(auditZones.status, 'COMPLETED'),
          inArray(audits.status, [...COMPLETED_AUDIT_STATUSES]),
          sql`${audits.auditType} <> 'WALK_BY'`,
          sql`${auditDate} <= (
            SELECT coalesce(a.completed_at, az.completed_at) FROM audit_zone az
            JOIN audit a ON a.id = az.audit_id WHERE az.id = ${auditZoneId})`,
        ),
      )
      .orderBy(desc(auditDate), desc(auditZones.id))
      .limit(limit);
  }

  /**
   * Each audit Zone's photo NCs per S: raised, and closed (VERIFIED). A withdrawn finding
   * (R-31) was never an NC; an overall suggestion has no S and is left out.
   */
  async readNcCountsBySection(tx: Transaction, auditZoneIds: readonly string[]) {
    if (auditZoneIds.length === 0) return [];
    return tx
      .select({
        auditZoneId: correctiveActions.auditZoneId,
        section: questionResponses.section,
        raised: sql<number>`count(*)::int`,
        closed: sql<number>`(count(*) FILTER (WHERE ${correctiveActions.status} = 'VERIFIED'))::int`,
      })
      .from(correctiveActions)
      .innerJoin(evidence, eq(evidence.id, correctiveActions.evidenceId))
      .innerJoin(questionResponses, eq(questionResponses.id, evidence.questionResponseId))
      .where(
        and(
          inArray(correctiveActions.auditZoneId, [...auditZoneIds]),
          sql`${correctiveActions.status} <> 'WITHDRAWN'`,
          isNull(evidence.deletedAt),
        ),
      )
      .groupBy(correctiveActions.auditZoneId, questionResponses.section);
  }

  /**
   * A summary's NC columns: per audit Zone, the nonconformities raised (a finding's
   * corrective action, not an overall suggestion, not withdrawn) and how many are verified.
   */
  async readNcCounts(tx: Transaction, auditZoneIds: readonly string[]) {
    if (auditZoneIds.length === 0) return [];
    return tx
      .select({
        auditZoneId: correctiveActions.auditZoneId,
        raised: sql<number>`count(*)::int`,
        closed: sql<number>`count(*) FILTER (WHERE ${correctiveActions.status} = 'VERIFIED')::int`,
      })
      .from(correctiveActions)
      .where(
        and(
          inArray(correctiveActions.auditZoneId, [...auditZoneIds]),
          sql`${correctiveActions.evidenceId} IS NOT NULL`,
          sql`${correctiveActions.status} <> 'WITHDRAWN'`,
        ),
      )
      .groupBy(correctiveActions.auditZoneId);
  }

  /**
   * A summary's month-wise chart: every scored, finished audit Zone of the Unit finished
   * since `since`, with its marks. The freeze groups them into IST months.
   */
  async readUnitScores(tx: Transaction, unitId: string, since: Date) {
    const auditDate = sql<Date>`coalesce(${audits.completedAt}, ${auditZones.completedAt})`.mapWith(
      audits.completedAt,
    );
    return tx
      .select({
        auditZoneId: auditZones.id,
        auditDate,
        rawScore: auditZones.rawScore,
        maxScore: auditZones.maxScore,
      })
      .from(auditZones)
      .innerJoin(audits, eq(audits.id, auditZones.auditId))
      .where(
        and(
          eq(audits.unitId, unitId),
          eq(auditZones.status, 'COMPLETED'),
          inArray(audits.status, [...COMPLETED_AUDIT_STATUSES]),
          sql`${audits.auditType} <> 'WALK_BY'`,
          sql`NOT app_audit_set_aside(${audits.id})`,
          sql`${auditDate} >= ${since.toISOString()}`,
        ),
      );
  }

  /** The auditor's selfie for the AUDITOR VERIFICATION box (§4.1 item 4). */
  async readSelfieKey(tx: Transaction, auditId: string): Promise<string | null> {
    const [row] = await tx
      .select({ objectKey: evidence.objectKey, redactedAt: evidence.redactedAt })
      .from(evidence)
      .innerJoin(audits, eq(audits.selfieEvidenceId, evidence.id))
      .where(eq(audits.id, auditId))
      .limit(1);
    if (!row || row.redactedAt) return null;
    return row.objectKey;
  }

  /**
   * One corrective action per nonconformity, with the attempt that answers it.
   *
   * The attempt taken is the **latest** one, which is what the after-evidence report
   * prints: a reopened item shows the resubmission, and the earlier attempts stay in the
   * history where CA-1 keeps them rather than in the document.
   */
  async readCorrectiveActions(tx: Transaction, auditZoneIds: readonly string[]) {
    if (auditZoneIds.length === 0) return [];
    return tx
      .select({
        id: correctiveActions.id,
        evidenceId: correctiveActions.evidenceId,
        auditZoneId: correctiveActions.auditZoneId,
        suggestion: correctiveActions.suggestion,
        suggestionNo: correctiveActions.suggestionNo,
        status: correctiveActions.status,
        dueAt: correctiveActions.dueAt,
        openedAt: correctiveActions.openedAt,
        resolvedAt: correctiveActions.resolvedAt,
        assignedZoneLeaderUserId: correctiveActions.assignedZoneLeaderUserId,
        unitId: correctiveActions.unitId,
        submissionOption: correctiveActionSubmissions.option,
        submittedByName: correctiveActionSubmissions.submittedByName,
        submittedAt: correctiveActionSubmissions.createdAt,
        description: correctiveActionSubmissions.description,
        explanation: correctiveActionSubmissions.explanation,
        afterEvidenceId: correctiveActionSubmissions.afterEvidenceId,
        afterObjectKey: evidence.objectKey,
        afterRedactedAt: evidence.redactedAt,
        afterCapturedAt: evidence.capturedAt,
        // R-43: the latest attempt's review — an approval beside the answer, or the
        // disapproval that reopened it — with the reviewer through 0041's definer function.
        reviewOutcome: correctiveActionSubmissions.reviewOutcome,
        reviewedAt: correctiveActionSubmissions.reviewedAt,
        reviewComment: correctiveActionSubmissions.reviewComment,
        reviewer: sql<{ name: string; role: Role } | null>`app_reviewer(${correctiveActionSubmissions.reviewedByUserId})`,
      })
      .from(correctiveActions)
      .leftJoin(
        correctiveActionSubmissions,
        and(
          eq(correctiveActionSubmissions.correctiveActionId, correctiveActions.id),
          // The latest attempt, resolved in SQL rather than by reading them all back.
          eq(
            correctiveActionSubmissions.attemptNo,
            sql`(SELECT max(s.attempt_no) FROM corrective_action_submission s
                  WHERE s.corrective_action_id = ${correctiveActions.id})`,
          ),
        ),
      )
      .leftJoin(evidence, eq(evidence.id, correctiveActionSubmissions.afterEvidenceId))
      .where(inArray(correctiveActions.auditZoneId, [...auditZoneIds]))
      .orderBy(asc(correctiveActions.id));
  }

  /** The generating Super Admin's own name, for the payload's "generated by". */
  async readUserName(tx: Transaction, userId: string): Promise<string> {
    const [row] = await tx
      .select({ fullName: users.fullName })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return row?.fullName ?? 'Unknown';
  }

  /**
   * The `audit_zone` rows a summary's `selectedZoneIds` names.
   *
   * The selection is by **Zone**, not by audit-Zone: a Super Admin picks Zones on a
   * screen. Each Zone contributes its most recently completed audit-Zone, which is what
   * "the Zone's score" means anywhere else in this system.
   */
  async resolveLatestAuditZones(
    tx: Transaction,
    unitId: string,
    zoneIds: readonly string[],
  ): Promise<string[]> {
    if (zoneIds.length === 0) return [];
    const rows = await tx
      .select({ id: auditZones.id })
      .from(auditZones)
      .innerJoin(audits, eq(audits.id, auditZones.auditId))
      .where(
        and(
          eq(audits.unitId, unitId),
          // R-83: a Zone's latest is the latest under its name, not on its record.
          inArray(sql`app_comparison_zone(${auditZones.id})`, [...zoneIds]),
          sql`${auditZones.completedAt} IS NOT NULL`,
          sql`${auditZones.id} = (
            SELECT az.id FROM audit_zone az
            INNER JOIN audit a ON a.id = az.audit_id
            WHERE app_comparison_zone(az.id) = app_comparison_zone(${auditZones.id})
              AND a.unit_id = ${unitId}
              AND az.completed_at IS NOT NULL
            ORDER BY az.completed_at DESC, az.id DESC
            LIMIT 1)`,
        ),
      )
      .orderBy(asc(auditZones.zoneCodeSnapshot), asc(auditZones.id));
    return rows.map((row) => row.id);
  }

  /**
   * The `audit_zone` rows a summary names directly — one Zone of one audit each.
   *
   * Only finished Zones of finished audits in this Unit resolve: a summary states scores,
   * and a Zone still being answered has none to state. An id that does not resolve is
   * dropped here and reported by the caller, never silently summarised as something else.
   */
  async resolveChosenAuditZones(
    tx: Transaction,
    unitId: string,
    auditZoneIds: readonly string[],
  ): Promise<string[]> {
    if (auditZoneIds.length === 0) return [];
    const rows = await tx
      .select({ id: auditZones.id })
      .from(auditZones)
      .innerJoin(audits, eq(audits.id, auditZones.auditId))
      .where(
        and(
          eq(audits.unitId, unitId),
          inArray(auditZones.id, [...auditZoneIds]),
          eq(auditZones.status, 'COMPLETED'),
          sql`${auditZones.completedAt} IS NOT NULL`,
          inArray(audits.status, [...COMPLETED_AUDIT_STATUSES]),
        ),
      )
      .orderBy(asc(audits.completedAt), asc(auditZones.sequenceNo), asc(auditZones.id));
    return rows.map((row) => row.id);
  }

  /**
   * R-75: the chosen audits of a zone-wise summary of summaries — finished Zones of finished
   * audits in this Unit, as `resolveChosenAuditZones` admits them, with the live Zone each
   * covered and whether it was scored, so the caller can insist on one Zone and on scores.
   */
  async resolveTrendAuditZones(tx: Transaction, unitId: string, auditZoneIds: readonly string[]) {
    if (auditZoneIds.length === 0) return [];
    return tx
      .select({ id: auditZones.id, zoneId: auditZones.zoneId, auditType: audits.auditType })
      .from(auditZones)
      .innerJoin(audits, eq(audits.id, auditZones.auditId))
      .where(
        and(
          eq(audits.unitId, unitId),
          inArray(auditZones.id, [...auditZoneIds]),
          eq(auditZones.status, 'COMPLETED'),
          sql`${auditZones.completedAt} IS NOT NULL`,
          inArray(audits.status, [...COMPLETED_AUDIT_STATUSES]),
        ),
      );
  }

  /**
   * R-75: the Summary reports a unit-wise summary of summaries compares — issued (READY)
   * summaries of this Unit only, with what each printed: its span, Zone count and scores.
   */
  async readIssuedSummaries(tx: Transaction, unitId: string, snapshotIds: readonly string[]) {
    if (snapshotIds.length === 0) return [];
    // Only what a trend point prints, read inside Postgres: a summary's payload carries every
    // Zone's checklist and photographs, and there is no limit on how many are compared.
    return tx
      .select({
        id: reportSnapshots.id,
        from: sql<string | null>`${reportSnapshots.payload}->'auditDateRange'->>'from'`,
        to: sql<string | null>`${reportSnapshots.payload}->'auditDateRange'->>'to'`,
        zoneCount: sql<number>`jsonb_array_length(${reportSnapshots.payload}->'zones')`,
        totals: sql<ReportPayload['totals']>`${reportSnapshots.payload}->'totals'`,
        sections: sql<ReportPayload['sections']>`${reportSnapshots.payload}->'sections'`,
        auditorNames: sql<string[]>`${reportSnapshots.payload}->'auditorNames'`,
      })
      .from(reportSnapshots)
      .where(
        and(
          eq(reportSnapshots.unitId, unitId),
          inArray(reportSnapshots.id, [...snapshotIds]),
          eq(reportSnapshots.kind, 'MULTI_ZONE_SUMMARY'),
          eq(reportSnapshots.status, 'READY'),
        ),
      );
  }

  /**
   * The same resolution for one audit conducted by several auditors together: each
   * selected Zone contributes its most recently completed audit-Zone **among the audits
   * of that assignment group**, so the summary is that combined audit and not whatever
   * was audited in the Unit since.
   */
  async resolveGroupAuditZones(
    tx: Transaction,
    unitId: string,
    assignmentGroupId: string,
    zoneIds: readonly string[],
  ): Promise<string[]> {
    if (zoneIds.length === 0) return [];
    const rows = await tx
      .select({ id: auditZones.id })
      .from(auditZones)
      .innerJoin(audits, eq(audits.id, auditZones.auditId))
      .innerJoin(auditAssignments, eq(auditAssignments.id, audits.assignmentId))
      .where(
        and(
          eq(audits.unitId, unitId),
          eq(auditAssignments.groupId, assignmentGroupId),
          inArray(auditZones.zoneId, [...zoneIds]),
          sql`${auditZones.completedAt} IS NOT NULL`,
          sql`${auditZones.id} = (
            SELECT az.id FROM audit_zone az
            INNER JOIN audit a ON a.id = az.audit_id
            INNER JOIN audit_assignment aa ON aa.id = a.assignment_id
            WHERE az.zone_id = ${auditZones.zoneId}
              AND a.unit_id = ${unitId}
              AND aa.group_id = ${assignmentGroupId}
              AND az.completed_at IS NOT NULL
            ORDER BY az.completed_at DESC, az.id DESC
            LIMIT 1)`,
        ),
      )
      .orderBy(asc(auditZones.zoneCodeSnapshot), asc(auditZones.id));
    return rows.map((row) => row.id);
  }

  private selectSnapshots(tx: Transaction) {
    return tx
      .select({
        id: reportSnapshots.id,
        kind: reportSnapshots.kind,
        version: reportSnapshots.version,
        supersedesSnapshotId: reportSnapshots.supersedesSnapshotId,
        unitId: reportSnapshots.unitId,
        auditId: reportSnapshots.auditId,
        auditZoneId: reportSnapshots.auditZoneId,
        selectedZoneIds: reportSnapshots.selectedZoneIds,
        selectedAuditZoneIds: reportSnapshots.selectedAuditZoneIds,
        selectedSnapshotIds: reportSnapshots.selectedSnapshotIds,
        assignmentGroupId: reportSnapshots.assignmentGroupId,
        payload: reportSnapshots.payload,
        payloadSchemaVersion: reportSnapshots.payloadSchemaVersion,
        templateVersion: reportSnapshots.templateVersion,
        status: reportSnapshots.status,
        pdfObjectKey: reportSnapshots.pdfObjectKey,
        pdfChecksumSha256: reportSnapshots.pdfChecksumSha256,
        pageCount: reportSnapshots.pageCount,
        generatedByUserId: reportSnapshots.generatedByUserId,
        // Through 0010's narrow definer function, not a join: the Coordinator and Zone
        // Leader who read a report may not see the Super Admin who generated it, and an
        // inner join would hide the whole report from exactly the people it is for.
        generatedByName: sql<string>`COALESCE(app_report_author_name(${reportSnapshots.generatedByUserId}), 'Unknown')`,
        generatedAt: reportSnapshots.generatedAt,
        renderedAt: reportSnapshots.renderedAt,
        failedReason: reportSnapshots.failedReason,
        withdrawnAt: reportSnapshots.withdrawnAt,
        withdrawnByUserId: reportSnapshots.withdrawnByUserId,
        createdAt: reportSnapshots.createdAt,
        updatedAt: reportSnapshots.updatedAt,
      })
      .from(reportSnapshots);
  }
}

/** Type-only helper: the payload column is typed, so a bad freeze is a compile error. */
export type FrozenPayload = ReportPayload;
