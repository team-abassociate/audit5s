import {
  REPORT_PAYLOAD_SCHEMA_VERSION,
  type ReportClosure,
  type ReportKind,
  type ReportNonconformity,
  type ReportOutcome,
  type ReportOverallAction,
  type ReportPayload,
  type ReportPhoto,
  type ReportQuestion,
  type ReportReview,
  type ReportSummaryExtras,
  type ReportTrend,
  type ReportZone,
  type SectionScorePayload,
  type SSection,
} from '@audit5s/contracts';
import {
  BRAND_TOKENS,
  RATING_BANDS,
  RESPONSE_TOKENS,
  S_SECTION_ORDER,
  awaitsResponse,
  bandFor,
  isSectionShown,
  istDateKey,
  percentageOf,
  reportZoneLabel,
} from '@audit5s/domain';
import type { ReportsRepository } from './reports.repository';

/**
 * Freezing a payload (§10.1, §10.2).
 *
 * Everything here is a pure transformation of rows already read. It is separate from the
 * repository and from the service for one reason: the byte-stability test (PART 15.7)
 * needs a payload it can hand straight to the renderer, and a freeze that could only be
 * produced by a live database would make that test a database test.
 *
 * Two rules are load-bearing and easy to get wrong:
 *
 *   * **Aggregation is `Σachieved / Σmax`, never the mean of percentages** (§10.3-C,
 *     confirmed by the sample: 1280 / 2092 = 61.2 %). Averaging zone percentages weights a
 *     ten-question walk-through the same as a fifty-question audit and produces a number
 *     the business did not agree to.
 *   * **A fully-NA section is `null`, not zero** (D4). It prints `N/A` and is excluded from
 *     its parent — `bandFor(null)` is `null`, which is why that function refuses to fall
 *     through to "Needs Support".
 */

type Rows<M extends keyof ReportsRepository> = Awaited<
  ReturnType<ReportsRepository[M] extends (...args: never[]) => unknown ? ReportsRepository[M] : never>
>;

export interface FreezeInput {
  kind: ReportKind;
  snapshotId: string;
  version: number;
  generatedAt: Date;
  generatedByName: string;
  unit: NonNullable<Rows<'readUnit'>>;
  zones: Rows<'readZones'>;
  sectionScores: Rows<'readSectionScores'>;
  responses: Rows<'readResponses'>;
  photos: Rows<'readPhotos'>;
  actions: Rows<'readCorrectiveActions'>;
  /** Null on a summary — §4.3 item 9: no auditor selfie in the summary. */
  selfieObjectKey: string | null;
  /** R-72: `auditZoneId → object key` of each Zone's auditee photo. */
  auditeePhotoKeys: ReadonlyMap<string, string>;
  /** A Zone report's trend, newest first; empty on a summary. */
  history: Rows<'readZoneHistory'>;
  /** A Zone report's every audit of the Zone up to this one, newest first, for its month chart. */
  monthHistory?: Rows<'readZoneHistory'>;
  /** A summary's `auditZoneId →` that Zone's last six scored audits, newest first. */
  summaryHistory?: ReadonlyMap<string, Rows<'readZoneHistory'>>;
  /** A summary's NC counts per audit Zone, over every audit in `summaryHistory`. */
  ncCounts?: Rows<'readNcCounts'>;
  /** A summary's Unit-wide scored audit Zones since audits began, for the month chart. */
  unitScores?: Rows<'readUnitScores'>;
  /** A Zone report's S-wise scores and per-S NC counts of each `history` audit Zone. */
  historySections?: Rows<'readSectionScores'>;
  historySectionNcs?: Rows<'readNcCountsBySection'>;
  /** `correctiveActionId → /ca/{token}`. Minted before the render, frozen here (R-14). */
  actionUrls: ReadonlyMap<string, string>;
  /** R-96: `YYYY-MM-DD` to print as the audit date of every Zone in the report. */
  reportDate?: string;
}

/**
 * R-96: the reported audits, re-dated for this document only. Applied to the rows before
 * anything is built from them, so the header, the file name, the score history and the month
 * charts cannot disagree. Evidence and answers keep their own dates, and so do other audits.
 */
function withReportDate(input: FreezeInput): FreezeInput {
  if (!input.reportDate) return input;
  // Noon in India: the chosen calendar day whichever way it is formatted.
  const auditDate = new Date(`${input.reportDate}T12:00:00+05:30`);
  const reported = new Set(input.zones.map((zone) => zone.auditZoneId));
  const redate = <T extends { auditZoneId: string; auditDate: Date | null }>(rows: readonly T[]): T[] =>
    rows.map((row) => (reported.has(row.auditZoneId) ? { ...row, auditDate } : row));
  return {
    ...input,
    zones: input.zones.map((zone) => ({ ...zone, auditCompletedAt: auditDate })),
    history: redate(input.history),
    ...(input.monthHistory ? { monthHistory: redate(input.monthHistory) } : {}),
    ...(input.unitScores ? { unitScores: redate(input.unitScores) } : {}),
    ...(input.summaryHistory
      ? { summaryHistory: new Map([...input.summaryHistory].map(([id, rows]) => [id, redate(rows)])) }
      : {}),
  };
}

function dateRangeOf(dates: readonly (string | null)[]) {
  const sorted = dates.filter((date): date is string => date !== null).sort();
  return sorted.length > 0 ? { from: sorted[0]!, to: sorted[sorted.length - 1]! } : null;
}

export function freezePayload(source: FreezeInput): ReportPayload {
  const input = withReportDate(source);
  const zones = input.zones.map((zone) => buildZone(zone, input));
  const scoredZones = zones.filter((zone) => zone.scored);

  // Σachieved / Σmax over the selected Zones only. A walk-by contributes nothing, which is
  // PART 11's "walk-by audits are excluded from every score metric" applied at the source
  // rather than remembered by each reader.
  const sections = sumSectionsAcross(scoredZones);
  const rawScore = sections.reduce((sum, section) => sum + section.raw, 0);
  const maxScore = sections.reduce((sum, section) => sum + section.max, 0);

  const isSummary = input.kind === 'MULTI_ZONE_SUMMARY';
  const auditorNames = [...new Set(zones.map((zone) => zone.auditorName))].sort();

  // A zone report has one audit; a summary spanning one audit still has one, and naming it
  // is more useful than blanking the block because the selection *could* have spanned more.
  const single = isSummary && new Set(zones.map((zone) => zone.auditId)).size !== 1 ? null : zones[0];

  return {
    schemaVersion: REPORT_PAYLOAD_SCHEMA_VERSION,
    kind: input.kind,
    snapshotId: input.snapshotId,
    version: input.version,
    generatedAt: input.generatedAt.toISOString(),
    generatedByName: input.generatedByName,
    unit: {
      id: input.unit.id,
      name: input.unit.name,
      address: joinAddress(input.unit),
    },
    audit: single
      ? {
          id: single.auditId,
          auditType: single.auditType,
          startedAt: single.auditDate,
          completedAt: single.auditDate,
          auditorName: single.auditorName,
          auditorLoginId: single.auditorLoginId,
          startLatitude: null,
          startLongitude: null,
          locationSuspicious: false,
          selfieObjectKey: isSummary ? null : input.selfieObjectKey,
        }
      : null,
    zones,
    totals: {
      applicableQuestions: scoredZones.reduce((sum, z) => sum + z.totals.applicableQuestions, 0),
      naQuestions: scoredZones.reduce((sum, z) => sum + z.totals.naQuestions, 0),
      rawScore,
      maxScore,
      scorePercentage: percentageOf(rawScore, maxScore),
    },
    sections,
    auditDateRange: dateRangeOf(zones.map((zone) => zone.auditDate)),
    ...(input.reportDate
      ? {
          reportDate: input.reportDate,
          actualAuditDateRange: dateRangeOf(source.zones.map(auditDateOf)),
        }
      : {}),
    auditorNames,
    closure: input.kind === 'AFTER_EVIDENCE_ZONE' ? closureOf(zones) : null,
    summaryExtras: isSummary
      ? { ...summaryExtrasOf(zones), monthly: monthlyOf(input.unitScores ?? [], input.generatedAt) }
      : null,
    // Frozen with the report, so one reopened in December keeps the palette it was issued
    // with even if the business repaints the scale in the meantime (§10.2).
    bands: RATING_BANDS.map((band) => ({ ...band })),
    responseTokens: Object.fromEntries(
      Object.entries(RESPONSE_TOKENS).map(([key, token]) => [key, { ...token }]),
    ),
    brand: { ...BRAND_TOKENS },
  };
}

// ------------------------------------------------------------------------------- zones

/** One audit Zone's S scores, in S order; an S with no row is all zeros, an unasked Safety absent. */
function sectionsOf(auditZoneId: string, sectionScores: FreezeInput['sectionScores']): SectionScorePayload[] {
  const rowOf = (section: SSection) =>
    sectionScores.find((score) => score.auditZoneId === auditZoneId && score.section === section);
  return S_SECTION_ORDER.filter((section) => isSectionShown(section, Boolean(rowOf(section)))).map((section) => {
    const row = rowOf(section);
    return {
      section,
      applicable: row?.applicable ?? 0,
      na: row?.na ?? 0,
      raw: row?.raw ?? 0,
      max: row?.max ?? 0,
      pct: row?.pct === null || row?.pct === undefined ? null : Number(row.pct),
    } satisfies SectionScorePayload;
  });
}

/** The date a report prints for an audit Zone: the audit's completion, else the Zone's. */
function auditDateOf(zone: FreezeInput['zones'][number]): string | null {
  return (zone.auditCompletedAt ?? zone.completedAt ?? zone.auditStartedAt)?.toISOString() ?? null;
}

function buildZone(zone: FreezeInput['zones'][number], input: FreezeInput): ReportZone {
  const scored = zone.auditType !== 'WALK_BY';

  const sections = sectionsOf(zone.auditZoneId, input.sectionScores);

  const questions: ReportQuestion[] = input.responses
    .filter((response) => response.auditZoneId === zone.auditZoneId)
    .map((response) => ({
      globalOrder: response.globalOrder,
      section: response.section,
      text: response.text,
      value: response.value,
      marks: response.marks ?? null,
      remark: response.remark,
    }));

  const photos = input.photos.filter((photo) => photo.auditZoneId === zone.auditZoneId);
  const actionByEvidence = new Map(
    input.actions.flatMap((action) => (action.evidenceId ? [[action.evidenceId, action] as const] : [])),
  );

  return {
    auditZoneId: zone.auditZoneId,
    auditId: zone.auditId,
    auditType: zone.auditType,
    zoneCode: zone.zoneCode,
    zoneName: zone.zoneName,
    zoneDescription: zone.zoneDescription,
    zoneLeaderName: zone.zoneLeaderName,
    auditeeName: zone.auditeeName,
    auditeePhotoObjectKey: input.auditeePhotoKeys.get(zone.auditZoneId) ?? null,
    departmentName: zone.departmentName,
    checklistVersionNo: zone.checklistVersionNo,
    auditDate: auditDateOf(zone),
    auditorName: zone.auditorName,
    auditorLoginId: zone.auditorLoginId,
    scored,
    totals: {
      applicableQuestions: scored ? zone.applicableQuestions : 0,
      naQuestions: scored ? zone.naQuestions : 0,
      rawScore: scored ? zone.rawScore : 0,
      maxScore: scored ? zone.maxScore : 0,
      scorePercentage: scored && zone.scorePercentage !== null ? Number(zone.scorePercentage) : null,
    },
    sections,
    zoneRemark: zone.zoneRemark,
    previousNcsAnswer: zone.previousNcsAnswer,
    questions,
    good: photos.filter((photo) => photo.classification === 'GOOD').map(toPhoto),
    nonconformities: photos
      .filter((photo) => photo.classification === 'NONCONFORMITY' && photo.kind !== 'SUMMARY_PHOTO')
      .map((photo) => toNonconformity(photo, actionByEvidence.get(photo.id), input.actionUrls)),
    // R-91: raised no action, so it prints as a photograph and not as a finding.
    summaryNonconformities: photos
      .filter((photo) => photo.classification === 'NONCONFORMITY' && photo.kind === 'SUMMARY_PHOTO')
      .map(toPhoto),
    overallActions: input.actions
      .filter(
        (action) =>
          action.auditZoneId === zone.auditZoneId &&
          action.suggestion !== null &&
          action.suggestionNo !== null &&
          // A suggestion the auditor deleted on a restart was withdrawn: it is not asked of
          // anybody any more, and the report no longer prints it (R-31, R-38).
          action.status !== 'WITHDRAWN',
      )
      .sort((a, b) => a.suggestionNo! - b.suggestionNo!)
      .map((action) => toOverallAction(action, input.actionUrls)),
    ...summaryHistoryOf(zone.auditZoneId, input),
    ...(scored && input.kind !== 'MULTI_ZONE_SUMMARY' && input.history.length > 0
      ? {
          history: toScorePoints(input.history).map((point) => ({
            ...point,
            sections: sectionsOf(point.auditZoneId, input.historySections ?? []),
            ncs: S_SECTION_ORDER.map((section) => {
              const row = input.historySectionNcs?.find(
                (count) => count.auditZoneId === point.auditZoneId && count.section === section,
              );
              return { section, raised: row?.raised ?? 0, closed: row?.closed ?? 0 };
            }),
          })),
          monthly: zoneMonthlyOf(input.monthHistory ?? input.history),
        }
      : {}),
  };
}

/** Oldest first, as a chart reads left to right. */
function toScorePoints(rows: FreezeInput['history']) {
  return [...rows].reverse().map((point) => ({
    auditZoneId: point.auditZoneId,
    auditDate: point.auditDate?.toISOString() ?? null,
    rawScore: point.rawScore,
    maxScore: point.maxScore,
    scorePercentage: point.scorePercentage === null ? null : Number(point.scorePercentage),
  }));
}

/**
 * A summary Zone's last six scores and the NCs raised and closed over those audits — and
 * over the selected one, in case it is a walk-by, which has no score but can raise NCs.
 */
function summaryHistoryOf(auditZoneId: string, input: FreezeInput): Pick<ReportZone, 'history' | 'historyNcs'> {
  const rows = input.summaryHistory?.get(auditZoneId);
  if (input.kind !== 'MULTI_ZONE_SUMMARY' || !rows) return {};
  const ids = new Set([auditZoneId, ...rows.map((row) => row.auditZoneId)]);
  const counts = (input.ncCounts ?? []).filter((row) => ids.has(row.auditZoneId));
  return {
    history: toScorePoints(rows),
    historyNcs: {
      raised: counts.reduce((sum, row) => sum + row.raised, 0),
      closed: counts.reduce((sum, row) => sum + row.closed, 0),
    },
  };
}

/** 1 October 2026 in India: audits began then, and no month chart starts earlier (owner, 2026-11-04). */
export const AUDITS_BEGAN_AT = new Date('2026-09-30T18:30:00.000Z');

type MonthRow = Pick<(FreezeInput['unitScores'] & {})[number], 'auditDate' | 'rawScore' | 'maxScore'>;

/** The Unit's score month by month, from October 2026 to the generation month. */
export function monthlyOf(rows: readonly MonthRow[], generatedAt: Date) {
  return monthsSinceAuditsBegan(rows, istDateKey(generatedAt)?.slice(0, 7));
}

/** A Zone's score month by month, from October 2026 to the month of `rows[0]`, this audit. */
export function zoneMonthlyOf(rows: FreezeInput['history']) {
  return monthsSinceAuditsBegan(rows, istDateKey(rows[0]?.auditDate)?.slice(0, 7));
}

/** Oldest first: Σachieved / Σmax over each month's audit Zones, null for a month with none. */
function monthsSinceAuditsBegan(rows: readonly MonthRow[], last: string | undefined) {
  const months: ReturnType<typeof monthScoreOf>[] = [];
  if (!last) return months;
  for (let date = new Date(Date.UTC(2026, 9, 1)); monthKeyOf(date) <= last; date.setUTCMonth(date.getUTCMonth() + 1)) {
    months.push(monthScoreOf(rows, monthKeyOf(date)));
  }
  return months;
}

function monthKeyOf(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthScoreOf(rows: readonly MonthRow[], month: string) {
  const inMonth = rows.filter((row) => istDateKey(row.auditDate)?.slice(0, 7) === month);
  const rawScore = inMonth.reduce((sum, row) => sum + row.rawScore, 0);
  const maxScore = inMonth.reduce((sum, row) => sum + row.maxScore, 0);
  return { month, rawScore, maxScore, scorePercentage: percentageOf(rawScore, maxScore) };
}

/**
 * R-38: one overall suggestion, with its link and — in an after-evidence report — the
 * answer, exactly as a nonconformity carries them. It has no before photo, and its
 * after-photo is optional.
 */
function toOverallAction(
  action: FreezeInput['actions'][number],
  urls: ReadonlyMap<string, string>,
): ReportOverallAction {
  return {
    correctiveActionId: action.id,
    suggestionNo: action.suggestionNo!,
    suggestion: action.suggestion!,
    status: action.status,
    dueAt: action.dueAt?.toISOString() ?? null,
    correctiveActionUrl: urls.get(action.id) ?? null,
    outcome: outcomeOf(action, {
      questionGlobalOrder: null,
      questionText: null,
      section: null,
    }),
    review: reviewOf(action),
  };
}

/**
 * R-43: the verdict on the latest attempt, or null while nobody has given one.
 *
 * APPROVED only beside an answer that stands — the item is settled. DISAPPROVED only while
 * the item waits for a new answer, which is what a disapproval did to it; once the Zone
 * Leader answers again, the latest attempt is the new, unreviewed one and this is null.
 * An attempt reopened after it was approved carries its approval, not the reopening, and
 * prints nothing here — CA-1 records a verdict once.
 */
function reviewOf(action: FreezeInput['actions'][number]): ReportReview | null {
  if (!action.reviewOutcome || !action.reviewedAt) return null;
  const verdict =
    action.reviewOutcome === 'VERIFIED' && action.status === 'VERIFIED'
      ? 'APPROVED'
      : action.reviewOutcome === 'REOPENED' && awaitsResponse(action.status)
        ? 'DISAPPROVED'
        : null;
  if (!verdict) return null;
  return {
    verdict,
    reviewerName: action.reviewer?.name ?? null,
    reviewerRole: action.reviewer?.role ?? null,
    reviewedAt: action.reviewedAt.toISOString(),
    comment: action.reviewComment,
  };
}

/**
 * The latest attempt, as the right half of a row prints it. Null while unanswered.
 *
 * An item waiting for an answer is unanswered **whatever attempts it has**: a Super Admin
 * who deletes a response (R-40) — which is a reopen — is saying that answer does not stand,
 * so the next report prints the row blank until the Zone Leader answers again, rather than
 * printing the rejected photograph as the outcome. The attempt itself stays in the history.
 */
function outcomeOf(
  action: FreezeInput['actions'][number],
  question: Pick<ReportPhoto, 'questionGlobalOrder' | 'questionText' | 'section'>,
): ReportOutcome | null {
  if (!action.submissionOption || awaitsResponse(action.status)) return null;
  return {
    option: action.submissionOption,
    submittedByName: action.submittedByName ?? '',
    submittedAt: (action.submittedAt ?? action.openedAt).toISOString(),
    description: action.description,
    afterPhoto: action.afterEvidenceId
      ? {
          evidenceId: action.afterEvidenceId,
          objectKey: action.afterRedactedAt ? null : action.afterObjectKey,
          redacted: action.afterRedactedAt !== null,
          remark: null,
          capturedAt: action.afterCapturedAt?.toISOString() ?? null,
          isSummaryFlagged: false,
          // Named, never spread. A finding passes its whole before-photo here, and a spread
          // copied that photo's `objectKey`, `evidenceId` and `capturedAt` over the after
          // photo's own — every after-evidence report printed the finding's photograph in
          // the AFTER PHOTO slot. `Pick` narrows the type, not the object.
          questionGlobalOrder: question.questionGlobalOrder,
          questionText: question.questionText,
          section: question.section,
          scoreAtCapture: null,
        }
      : null,
    explanation: action.explanation,
    verified: action.status === 'VERIFIED',
    verifiedAt: action.resolvedAt?.toISOString() ?? null,
  };
}

/**
 * A photograph. `objectKey` is null once redacted (R-5) and the renderer prints the
 * placeholder with "Photo removed" — the caption, the remark and the finding all stay.
 */
function toPhoto(photo: FreezeInput['photos'][number]): ReportPhoto {
  return {
    evidenceId: photo.id,
    objectKey: photo.redactedAt ? null : photo.objectKey,
    redacted: photo.redactedAt !== null,
    remark: photo.remark,
    capturedAt: photo.capturedAt?.toISOString() ?? null,
    isSummaryFlagged: photo.isSummaryFlagged,
    questionGlobalOrder: photo.questionGlobalOrder,
    questionText: photo.questionText,
    section: photo.section,
    scoreAtCapture: photo.scoreAtCapture,
    ...(photo.kind === 'SUMMARY_PHOTO' ? { summaryOnly: true } : {}),
  };
}

function toNonconformity(
  photo: FreezeInput['photos'][number],
  action: FreezeInput['actions'][number] | undefined,
  urls: ReadonlyMap<string, string>,
): ReportNonconformity {
  const base = toPhoto(photo);
  if (!action) {
    // A nonconformity with no action is only reachable before completion, and a report is
    // only generated after it. Rendering the finding without a button beats omitting the
    // finding, so this degrades rather than throwing.
    return {
      ...base,
      correctiveActionId: photo.id,
      status: 'OPEN',
      dueAt: null,
      correctiveActionUrl: null,
      outcome: null,
      review: null,
    };
  }

  return {
    ...base,
    correctiveActionId: action.id,
    status: action.status,
    dueAt: action.dueAt?.toISOString() ?? null,
    correctiveActionUrl: urls.get(action.id) ?? null,
    outcome: outcomeOf(action, base),
    review: reviewOf(action),
  };
}

// ------------------------------------------------------------- summary of summaries

export interface TrendFreezeInput {
  snapshotId: string;
  version: number;
  generatedAt: Date;
  generatedByName: string;
  unit: FreezeInput['unit'];
  trend: ReportTrend;
  auditorNames: readonly string[];
}

/**
 * R-75: a summary of summaries. Its points are frozen as given (oldest first) and its own
 * totals are Σachieved / Σmax over them — the same rule as every other summary, never the
 * mean of their percentages. It prints no Zone, photograph or link, so it carries none.
 */
export function freezeTrendPayload(input: TrendFreezeInput): ReportPayload {
  const points = [...input.trend.points].sort(
    (a, b) => (a.to ?? a.from ?? '').localeCompare(b.to ?? b.from ?? '') || a.id.localeCompare(b.id),
  );
  const sections = sumSectionsAcross(points);
  const rawScore = sections.reduce((sum, section) => sum + section.raw, 0);
  const maxScore = sections.reduce((sum, section) => sum + section.max, 0);
  const dates = points.flatMap((point) => [point.from, point.to]).filter((date): date is string => date !== null).sort();

  return {
    schemaVersion: REPORT_PAYLOAD_SCHEMA_VERSION,
    kind: 'TREND_SUMMARY',
    snapshotId: input.snapshotId,
    version: input.version,
    generatedAt: input.generatedAt.toISOString(),
    generatedByName: input.generatedByName,
    unit: { id: input.unit.id, name: input.unit.name, address: joinAddress(input.unit) },
    audit: null,
    zones: [],
    totals: {
      applicableQuestions: points.reduce((sum, point) => sum + point.totals.applicableQuestions, 0),
      naQuestions: points.reduce((sum, point) => sum + point.totals.naQuestions, 0),
      rawScore,
      maxScore,
      scorePercentage: percentageOf(rawScore, maxScore),
    },
    sections,
    auditDateRange: dates.length > 0 ? { from: dates[0]!, to: dates[dates.length - 1]! } : null,
    auditorNames: [...new Set(input.auditorNames)].sort(),
    closure: null,
    summaryExtras: null,
    trend: { ...input.trend, points },
    bands: RATING_BANDS.map((band) => ({ ...band })),
    responseTokens: Object.fromEntries(
      Object.entries(RESPONSE_TOKENS).map(([key, token]) => [key, { ...token }]),
    ),
    brand: { ...BRAND_TOKENS },
  };
}

/** Zone-wise points: one per chosen audit of the Zone, read from its stored scores. */
export function zoneTrend(
  zones: FreezeInput['zones'],
  sectionScores: FreezeInput['sectionScores'],
): ReportTrend {
  const points = zones.map((zone) => {
    const date = auditDateOf(zone);
    return {
      id: zone.auditZoneId,
      from: date,
      to: date,
      zoneCount: 1,
      totals: {
        applicableQuestions: zone.applicableQuestions,
        naQuestions: zone.naQuestions,
        rawScore: zone.rawScore,
        maxScore: zone.maxScore,
        scorePercentage: zone.scorePercentage === null ? null : Number(zone.scorePercentage),
      },
      sections: sectionsOf(zone.auditZoneId, sectionScores),
      auditType: zone.auditType,
    };
  });
  // Named as the latest audit named it: a Zone renamed since reads as it is now known.
  const latest = [...zones].sort((a, b) => (auditDateOf(a) ?? '').localeCompare(auditDateOf(b) ?? '')).at(-1);
  return { scope: 'ZONE', zoneLabel: latest ? reportZoneLabel(latest) : null, points };
}

/**
 * Unit-wise points from audits: one per chosen audit, Cross or External, over the Zones of
 * it that were chosen — Σachieved / Σmax across them, as every summary sums.
 */
export function auditTrend(
  zones: FreezeInput['zones'],
  sectionScores: FreezeInput['sectionScores'],
): ReportTrend {
  const byAudit = new Map<string, FreezeInput['zones'][number][]>();
  for (const zone of zones) byAudit.set(zone.auditId, [...(byAudit.get(zone.auditId) ?? []), zone]);
  const points = [...byAudit].map(([auditId, ofAudit]) => {
    const date = auditDateOf(ofAudit[0]!);
    const rawScore = ofAudit.reduce((sum, zone) => sum + zone.rawScore, 0);
    const maxScore = ofAudit.reduce((sum, zone) => sum + zone.maxScore, 0);
    return {
      id: auditId,
      from: date,
      to: date,
      zoneCount: ofAudit.length,
      totals: {
        applicableQuestions: ofAudit.reduce((sum, zone) => sum + zone.applicableQuestions, 0),
        naQuestions: ofAudit.reduce((sum, zone) => sum + zone.naQuestions, 0),
        rawScore,
        maxScore,
        scorePercentage: percentageOf(rawScore, maxScore),
      },
      sections: sumSectionsAcross(ofAudit.map((zone) => ({ sections: sectionsOf(zone.auditZoneId, sectionScores) }))),
      auditType: ofAudit[0]!.auditType,
    };
  });
  return { scope: 'UNIT', zoneLabel: null, points };
}

/** Unit-wise points: one per chosen Summary report, exactly as that report printed it. */
export function unitTrend(summaries: Rows<'readIssuedSummaries'>): ReportTrend {
  return {
    scope: 'UNIT',
    zoneLabel: null,
    points: summaries.map(({ id, from, to, zoneCount, totals, sections }) => ({
      id,
      from,
      to,
      zoneCount,
      totals,
      sections,
    })),
  };
}

// ------------------------------------------------------------------------ aggregations

/** §10.3-C: summed achieved over summed applicable max, per S, across the selection. */
function sumSectionsAcross(
  zones: readonly { sections: readonly SectionScorePayload[] }[],
): SectionScorePayload[] {
  const asked = (section: SSection) => zones.some((zone) => zone.sections.some((s) => s.section === section));
  return S_SECTION_ORDER.filter((section) => isSectionShown(section, asked(section))).map((section) => {
    const parts = zones.map((zone) => zone.sections.find((s) => s.section === section));
    const applicable = parts.reduce((sum, part) => sum + (part?.applicable ?? 0), 0);
    const na = parts.reduce((sum, part) => sum + (part?.na ?? 0), 0);
    const raw = parts.reduce((sum, part) => sum + (part?.raw ?? 0), 0);
    const max = parts.reduce((sum, part) => sum + (part?.max ?? 0), 0);
    return { section, applicable, na, raw, max, pct: percentageOf(raw, max) };
  });
}

/** §10.3-B's closure block, over the Zones in the report. */
function closureOf(zones: readonly ReportZone[]): ReportClosure {
  const items = zones.flatMap((zone) => zone.nonconformities);
  const closed = items.filter(
    (item) => item.status === 'VERIFIED' && item.outcome?.option === 'COMPLETED',
  ).length;
  const notPossible = items.filter(
    (item) => item.status === 'VERIFIED' && item.outcome?.option === 'NOT_POSSIBLE',
  ).length;
  const open = items.length - closed - notPossible;

  const durations = items
    .filter((item) => item.outcome?.verifiedAt)
    .map((item) => {
      const submitted = Date.parse(item.outcome!.submittedAt);
      const verified = Date.parse(item.outcome!.verifiedAt!);
      return (verified - submitted) / 3_600_000;
    })
    .filter((hours) => Number.isFinite(hours) && hours >= 0);

  return {
    nonconformities: items.length,
    closed,
    notPossible,
    open,
    closureRatePercentage: percentageOf(closed + notPossible, items.length),
    averageClosureHours:
      durations.length === 0
        ? null
        : Math.round((durations.reduce((sum, hours) => sum + hours, 0) / durations.length) * 100) /
          100,
  };
}

/** §10.3-C's added blocks: rankings, histogram and the nonconformity summary. */
function summaryExtrasOf(zones: readonly ReportZone[]): ReportSummaryExtras {
  const ranked = zones
    .filter((zone) => zone.scored && zone.totals.scorePercentage !== null)
    .map((zone) => ({
      zoneCode: zone.zoneCode,
      zoneName: zone.zoneName,
      zoneDescription: zone.zoneDescription,
      pct: zone.totals.scorePercentage!,
      weakestSection: weakestSectionOf(zone),
    }))
    .sort((a, b) => b.pct - a.pct || a.zoneCode.localeCompare(b.zoneCode));

  const top = Math.min(5, ranked.length);
  const items = zones.flatMap((zone) => zone.nonconformities);

  // "Recurrent questions": the same check point failing in more than one selected Zone.
  // Counted by Zone rather than by photograph, so three photos of one shelf in one Zone do
  // not read as a pattern across the Unit.
  const byQuestion = new Map<number, { text: string | null; zones: Set<string> }>();
  for (const zone of zones) {
    for (const item of zone.nonconformities) {
      if (item.questionGlobalOrder === null) continue;
      const entry = byQuestion.get(item.questionGlobalOrder) ?? {
        text: item.questionText,
        zones: new Set<string>(),
      };
      entry.zones.add(zone.auditZoneId);
      byQuestion.set(item.questionGlobalOrder, entry);
    }
  }

  return {
    highest: ranked
      .slice(0, top)
      .map(({ zoneCode, zoneName, zoneDescription, pct }) => ({
        zoneCode,
        zoneName,
        zoneDescription,
        pct,
      })),
    lowest: ranked.slice(-top).reverse(),
    histogram: RATING_BANDS.map((band) => ({
      token: band.token,
      label: band.label,
      count: ranked.filter((zone) => bandFor(zone.pct)?.token === band.token).length,
    })),
    nonconformitySummary: {
      open: items.filter((item) => item.status === 'OPEN' || item.status === 'REOPENED').length,
      submitted: items.filter(
        (item) => item.status === 'ACTION_SUBMITTED' || item.status === 'NOT_POSSIBLE',
      ).length,
      verified: items.filter((item) => item.status === 'VERIFIED').length,
      recurrent: [...byQuestion.entries()]
        .filter(([, entry]) => entry.zones.size > 1)
        .sort((a, b) => b[1].zones.size - a[1].zones.size || a[0] - b[0])
        .slice(0, 10)
        .map(([order, entry]) => ({
          questionGlobalOrder: order,
          questionText: entry.text,
          zones: entry.zones.size,
        })),
    },
  };
}

/** The S a Zone is weakest in — §10.3-C's "dominant weak S". Null when none is applicable. */
function weakestSectionOf(zone: ReportZone): SSection | null {
  let weakest: { section: SSection; pct: number } | null = null;
  for (const section of zone.sections) {
    if (section.pct === null) continue;
    if (!weakest || section.pct < weakest.pct) {
      weakest = { section: section.section, pct: section.pct };
    }
  }
  return weakest?.section ?? null;
}

function joinAddress(unit: { address: string | null; city: string | null; state: string | null }) {
  const parts = [unit.address, unit.city, unit.state].filter(
    (part): part is string => typeof part === 'string' && part.trim() !== '',
  );
  return parts.length > 0 ? parts.join(', ') : null;
}
