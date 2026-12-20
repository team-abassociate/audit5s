import { describe, expect, it } from 'vitest';
import { AUDITS_BEGAN_AT, auditTrend, freezePayload, freezeTrendPayload, monthlyOf, unitTrend, zoneMonthlyOf, type FreezeInput } from './report-payload';
import { reportFileName } from './report-file-name';
import { reportSubject } from './report-subject';

/**
 * Field report, 2026-09-30: an after-evidence report printed each finding's own photograph
 * in its AFTER PHOTO slot. The Zone Leader's photograph was stored and cited correctly; the
 * freeze copied the before-photo's fields over it, so the PDF drew one image twice.
 */

const BEFORE_KEY = 'evidence/unit-1/audit-1/zone-1/before.jpg';
const AFTER_KEY = 'corrective/unit-1/action-1/attempt-1/after.jpg';

function input(): FreezeInput {
  const at = new Date('2026-09-23T06:00:00Z');
  return {
    kind: 'AFTER_EVIDENCE_ZONE',
    snapshotId: 'snapshot-1',
    version: 2,
    generatedAt: new Date('2026-09-30T10:00:00Z'),
    generatedByName: 'Sam Admin',
    unit: { id: 'unit-1', name: 'Unit A', address: null, city: null, state: null },
    zones: [
      {
        auditZoneId: 'zone-1',
        auditId: 'audit-1',
        auditType: 'EXTERNAL_5S',
        zoneCode: '16',
        zoneName: 'Trimming',
        zoneDescription: null,
        zoneLeaderName: 'A Leader',
        auditeeName: 'S. Patil',
        departmentName: 'Production',
        checklistVersionNo: 1,
        auditCompletedAt: at,
        completedAt: at,
        auditStartedAt: at,
        auditorName: 'An Auditor',
        auditorLoginId: 'AA0001',
        applicableQuestions: 1,
        naQuestions: 0,
        rawScore: 0,
        maxScore: 2,
        scorePercentage: '0',
        zoneRemark: null,
      },
    ],
    sectionScores: [],
    responses: [],
    photos: [
      {
        id: 'before-1',
        auditZoneId: 'zone-1',
        objectKey: BEFORE_KEY,
        redactedAt: null,
        classification: 'NONCONFORMITY',
        remark: 'Scrap on the floor',
        capturedAt: at,
        isSummaryFlagged: false,
        scoreAtCapture: 'SCORE_0',
        questionGlobalOrder: 1,
        questionText: 'Only required material at the line',
        section: 'S1_SORT',
      },
    ],
    actions: [
      {
        id: 'action-1',
        evidenceId: 'before-1',
        auditZoneId: 'zone-1',
        suggestion: null,
        suggestionNo: null,
        status: 'VERIFIED',
        dueAt: null,
        openedAt: at,
        resolvedAt: new Date('2026-09-30T09:00:00Z'),
        assignedZoneLeaderUserId: null,
        unitId: 'unit-1',
        submissionOption: 'COMPLETED',
        submittedByName: 'A Leader',
        submittedAt: new Date('2026-09-30T08:00:00Z'),
        description: 'Cleared',
        explanation: null,
        afterEvidenceId: 'after-1',
        afterObjectKey: AFTER_KEY,
        afterRedactedAt: null,
        afterCapturedAt: new Date('2026-09-30T07:55:00Z'),
        reviewOutcome: null,
        reviewedAt: null,
        reviewComment: null,
        reviewer: null,
      },
    ],
    selfieObjectKey: null,
    auditeePhotoKeys: new Map([['zone-1', 'auditee-key']]),
    history: [],
    actionUrls: new Map(),
  } as unknown as FreezeInput;
}

describe('freezePayload', () => {
  it('prints the chosen report date everywhere, and keeps the real dates beside it (R-96)', () => {
    const base = input();
    const at = new Date('2026-11-02T06:00:00Z');
    const earlier = new Date('2026-10-05T06:00:00Z');
    const zone = { ...base.zones[0]!, auditCompletedAt: at };
    const later = { ...zone, auditZoneId: 'zone-2', auditCompletedAt: new Date('2026-11-04T06:00:00Z') };
    const history = [
      { auditZoneId: 'zone-1', auditDate: at, rawScore: 70, maxScore: 80, scorePercentage: '87.500' },
      { auditZoneId: 'zone-0', auditDate: earlier, rawScore: 50, maxScore: 80, scorePercentage: '62.500' },
    ];
    const dated = { ...base, zones: [zone], history, monthHistory: history, reportDate: '2026-10-31' };

    const payload = freezePayload(dated);
    const printed = '2026-10-31T06:30:00.000Z';
    expect(payload.zones[0]!.auditDate).toBe(printed);
    expect(payload.audit!.completedAt).toBe(printed);
    expect(payload.auditDateRange).toEqual({ from: printed, to: printed });
    // Only the reported audit moves, and its score moves to the printed date's month.
    expect(payload.zones[0]!.history!.map((point) => point.auditDate)).toEqual([earlier.toISOString(), printed]);
    expect(payload.zones[0]!.monthly).toMatchObject([{ month: '2026-10', rawScore: 120, maxScore: 160 }]);
    // Evidence keeps its own date, and the real audit date is frozen with the report.
    expect(payload.zones[0]!.nonconformities[0]!.capturedAt).toBe('2026-09-23T06:00:00.000Z');
    expect(payload.reportDate).toBe('2026-10-31');
    expect(payload.actualAuditDateRange).toEqual({ from: at.toISOString(), to: at.toISOString() });
    expect(reportSubject(payload)).toMatchObject({ auditedTo: at.toISOString(), reportDate: '2026-10-31' });
    expect(reportFileName(payload)).toContain('31 Oct 2026');

    // A summary over several days prints the one day.
    const summary = freezePayload({
      ...dated,
      kind: 'MULTI_ZONE_SUMMARY',
      zones: [zone, later],
      unitScores: [{ auditZoneId: 'zone-1', auditDate: at, rawScore: 70, maxScore: 80 }],
      generatedAt: new Date('2026-11-05T06:00:00Z'),
    });
    expect(summary.auditDateRange).toEqual({ from: printed, to: printed });
    expect(summary.summaryExtras!.monthly).toMatchObject([
      { month: '2026-10', rawScore: 70 },
      { month: '2026-11', scorePercentage: null },
    ]);
    expect(reportSubject(summary)).toMatchObject({
      auditedFrom: at.toISOString(),
      auditedTo: '2026-11-04T06:00:00.000Z',
    });
  });

  it('carries no report date when none was chosen', () => {
    const payload = freezePayload(input());
    expect(payload).not.toHaveProperty('reportDate');
    expect(payload).not.toHaveProperty('actualAuditDateRange');
  });

  it('prints a Nonconformity summary photo of its own apart from the findings (R-91)', () => {
    const base = input();
    const own = {
      ...base.photos[0]!,
      id: 'summary-1',
      kind: 'SUMMARY_PHOTO',
      objectKey: 'evidence/unit-1/audit-1/zone-1/summary.jpg',
      remark: 'Oil under the press',
      isSummaryFlagged: true,
      scoreAtCapture: null,
      questionGlobalOrder: null,
      questionText: null,
      section: null,
    };
    const [zone] = freezePayload({ ...base, photos: [...base.photos, own] } as FreezeInput).zones;
    // It raised no action, so it is not a finding.
    expect(zone!.nonconformities.map((item) => item.evidenceId)).toEqual(['before-1']);
    expect(zone!.summaryNonconformities).toMatchObject([
      { evidenceId: 'summary-1', remark: 'Oil under the press', isSummaryFlagged: true, summaryOnly: true },
    ]);
  });

  it('carries the auditee and their photo onto the Zone (R-72)', () => {
    const [zone] = freezePayload(input()).zones;
    expect(zone).toMatchObject({ auditeeName: 'S. Patil', auditeePhotoObjectKey: 'auditee-key' });
  });

  it('prints a Zone report’s history oldest first, and none on a summary', () => {
    const history = [
      { auditZoneId: 'zone-1', auditDate: new Date('2026-09-23T06:00:00Z'), rawScore: 70, maxScore: 80, scorePercentage: '87.500' },
      { auditZoneId: 'zone-0', auditDate: new Date('2026-08-20T06:00:00Z'), rawScore: 50, maxScore: 80, scorePercentage: '62.500' },
    ];
    const [zone] = freezePayload({ ...input(), history }).zones;
    expect(zone!.history).toMatchObject([
      { auditZoneId: 'zone-0', auditDate: '2026-08-20T06:00:00.000Z', rawScore: 50, maxScore: 80, scorePercentage: 62.5 },
      { auditZoneId: 'zone-1', auditDate: '2026-09-23T06:00:00.000Z', rawScore: 70, maxScore: 80, scorePercentage: 87.5 },
    ]);

    const [summarised] = freezePayload({ ...input(), kind: 'MULTI_ZONE_SUMMARY', history }).zones;
    expect(summarised!.history).toBeUndefined();
  });

  it('keeps a finding’s after photo its own, not the before photo', () => {
    const [finding] = freezePayload(input()).zones[0]!.nonconformities;

    expect(finding!.objectKey).toBe(BEFORE_KEY);
    expect(finding!.outcome!.afterPhoto).toMatchObject({
      evidenceId: 'after-1',
      objectKey: AFTER_KEY,
      capturedAt: '2026-09-30T07:55:00.000Z',
      remark: null,
      // The question it answers is the finding's, which is what the caption prints.
      questionGlobalOrder: 1,
      section: 'S1_SORT',
    });
  });

  it('prints a deleted response as unanswered until the Zone Leader answers again (R-40)', () => {
    const reopened = input();
    // Deleting a response is the reopen edge; the attempt is still the latest one.
    reopened.actions[0]!.status = 'REOPENED';
    reopened.actions[0]!.resolvedAt = null;

    const [finding] = freezePayload(reopened).zones[0]!.nonconformities;

    expect(finding!.status).toBe('REOPENED');
    expect(finding!.outcome).toBeNull();
    // The finding's own photograph is unaffected.
    expect(finding!.objectKey).toBe(BEFORE_KEY);
  });

  /** R-43: who reviewed the latest answer, carried beside it — or in its place. */
  describe('the review', () => {
    const reviewed = (
      status: 'VERIFIED' | 'REOPENED',
      outcome: 'VERIFIED' | 'REOPENED' | null,
    ): FreezeInput => {
      const frozen = input();
      const action = frozen.actions[0]! as FreezeInput['actions'][number];
      action.status = status;
      if (status === 'REOPENED') action.resolvedAt = null;
      action.reviewOutcome = outcome;
      action.reviewedAt = outcome ? new Date('2026-10-01T05:30:00Z') : null;
      action.reviewComment = outcome === 'REOPENED' ? 'Scrap is back under the bench' : null;
      action.reviewer = outcome ? { name: 'Cole Coord', role: 'COORDINATOR' } : null;
      return frozen;
    };

    it('says nothing of a closure nobody reviewed, and still prints it', () => {
      const [finding] = freezePayload(reviewed('VERIFIED', null)).zones[0]!.nonconformities;
      expect(finding!.review).toBeNull();
      expect(finding!.outcome?.afterPhoto?.objectKey).toBe(AFTER_KEY);
    });

    it('names the approver and their role beside the answer', () => {
      const [finding] = freezePayload(reviewed('VERIFIED', 'VERIFIED')).zones[0]!.nonconformities;
      expect(finding!.outcome).not.toBeNull();
      expect(finding!.review).toEqual({
        verdict: 'APPROVED',
        reviewerName: 'Cole Coord',
        reviewerRole: 'COORDINATOR',
        reviewedAt: '2026-10-01T05:30:00.000Z',
        comment: null,
      });
    });

    it('drops a disapproved answer and keeps who disapproved it, and why', () => {
      const [finding] = freezePayload(reviewed('REOPENED', 'REOPENED')).zones[0]!.nonconformities;
      expect(finding!.outcome).toBeNull();
      expect(finding!.review).toMatchObject({
        verdict: 'DISAPPROVED',
        reviewerName: 'Cole Coord',
        comment: 'Scrap is back under the bench',
      });
    });
  });
});

describe('freezeTrendPayload (R-75)', () => {
  const section = (raw: number, max: number) =>
    (['S1_SORT', 'S2_SET_IN_ORDER', 'S3_SHINE', 'S4_STANDARDIZE', 'S5_SUSTAIN'] as const).map((s, i) => ({
      section: s,
      applicable: i === 0 ? 10 : 0,
      na: 0,
      raw: i === 0 ? raw : 0,
      max: i === 0 ? max : 0,
      pct: i === 0 ? (raw / max) * 100 : null,
    }));
  const summary = (id: string, from: string, raw: number, max: number) => ({
    id,
    from,
    to: from,
    zoneCount: 3,
    totals: { applicableQuestions: 10, naQuestions: 0, rawScore: raw, maxScore: max, scorePercentage: (raw / max) * 100 },
    sections: section(raw, max),
    auditorNames: ['B. Auditor', 'A. Auditor'],
  });

  it('orders points oldest first and sums marks rather than averaging percentages', () => {
    const payload = freezeTrendPayload({
      snapshotId: 'snapshot-1',
      version: 1,
      generatedAt: new Date('2026-10-31T10:00:00Z'),
      generatedByName: 'Sam Admin',
      unit: { id: 'unit-1', name: 'Unit A', address: null, city: null, state: null },
      // A big summary at 90% and a small one at 10%: the mean would be 50%.
      trend: unitTrend([summary('late', '2026-09-01T00:00:00.000Z', 9, 10), summary('early', '2026-08-01T00:00:00.000Z', 90, 100)]),
      auditorNames: ['B. Auditor', 'A. Auditor', 'A. Auditor'],
    });

    expect(payload.kind).toBe('TREND_SUMMARY');
    expect(payload.trend!.points.map((point) => point.id)).toEqual(['early', 'late']);
    expect(payload.totals).toMatchObject({ rawScore: 99, maxScore: 110 });
    expect(payload.totals.scorePercentage).toBeCloseTo(90, 3);
    expect(payload.auditDateRange).toEqual({ from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' });
    expect(payload.auditorNames).toEqual(['A. Auditor', 'B. Auditor']);
    expect(payload.zones).toEqual([]);
  });
});

describe('a unit-wise trend from audits (R-75)', () => {
  it('makes one point per audit, Cross or External, summing its Zones’ marks', () => {
    const base = input().zones[0]!;
    const zone = (auditZoneId: string, auditId: string, auditType: 'EXTERNAL_5S' | 'CROSS_5S', raw: number, max: number) => ({
      ...base,
      auditZoneId,
      auditId,
      auditType,
      rawScore: raw,
      maxScore: max,
    });
    const trend = auditTrend(
      [zone('z-1', 'external', 'EXTERNAL_5S', 9, 10), zone('z-2', 'external', 'EXTERNAL_5S', 1, 10), zone('z-3', 'cross', 'CROSS_5S', 5, 10)],
      [],
    );
    expect(trend.scope).toBe('UNIT');
    expect(trend.points.map((point) => [point.id, point.auditType, point.zoneCount, point.totals.scorePercentage])).toEqual([
      ['external', 'EXTERNAL_5S', 2, 50],
      ['cross', 'CROSS_5S', 1, 50],
    ]);
  });
});

describe('the summary’s month-wise Unit score', () => {
  it('runs from October 2026 to the generation month, Σ/Σ, null when empty', () => {
    const rows = [
      // 30 Sept 20:00 UTC is 1 Oct in India: October's.
      { auditDate: new Date('2026-09-30T20:00:00Z'), rawScore: 30, maxScore: 40 },
      { auditDate: new Date('2026-10-10T06:00:00Z'), rawScore: 10, maxScore: 60 },
      { auditDate: new Date('2026-12-01T06:00:00Z'), rawScore: 9, maxScore: 10 },
      // Before audits began: dropped.
      { auditDate: new Date('2026-09-15T06:00:00Z'), rawScore: 1, maxScore: 100 },
    ];
    const months = monthlyOf(rows, new Date('2026-12-15T06:00:00Z'));
    expect(months.map((m) => m.month)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(months[0]).toMatchObject({ rawScore: 40, maxScore: 100, scorePercentage: 40 });
    expect(months[1]!.scorePercentage).toBeNull();
    expect(months[2]!.scorePercentage).toBe(90);
    // The query's lower bound is the first instant of that October, in India.
    expect(AUDITS_BEGAN_AT.toISOString()).toBe('2026-09-30T18:30:00.000Z');
  });
});

describe('a Zone’s month-wise score', () => {
  const row = (auditDate: string, rawScore: number, maxScore: number) => ({
    auditZoneId: auditDate,
    auditDate: new Date(auditDate),
    rawScore,
    maxScore,
    scorePercentage: String((rawScore / maxScore) * 100),
  });

  it('runs from October 2026 to this audit’s month, Σ/Σ, null when empty', () => {
    const months = zoneMonthlyOf([
      // Newest first. 31 Dec 20:00 UTC is 1 Jan in India: January's.
      row('2026-12-31T20:00:00Z', 9, 10),
      row('2026-10-20T06:00:00Z', 10, 60),
      row('2026-10-05T06:00:00Z', 30, 40),
      // Before audits began: not charted.
      row('2026-09-15T06:00:00Z', 1, 100),
    ]);
    expect(months.map((m) => m.month)).toEqual(['2026-10', '2026-11', '2026-12', '2027-01']);
    expect(months[0]).toMatchObject({ rawScore: 40, maxScore: 100, scorePercentage: 40 });
    expect(months[1]!.scorePercentage).toBeNull();
    expect(months[3]!.scorePercentage).toBe(90);
  });

  it('charts nothing for an audit before October 2026', () => {
    expect(zoneMonthlyOf([row('2026-09-15T06:00:00Z', 1, 100)])).toEqual([]);
    expect(zoneMonthlyOf([])).toEqual([]);
  });
});
