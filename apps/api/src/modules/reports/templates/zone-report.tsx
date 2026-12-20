import { S_SECTION_ORDER, S_SECTION_LABELS, S_SECTION_SHORT_LABELS, formatMonthYear, reportZoneLabel, sectionLabel, sectionsPresent } from '@audit5s/domain';
import type { SSection } from '@audit5s/contracts';
import type {
  ReportNonconformity,
  ReportOutcome,
  ReportOverallAction,
  ReportPayload,
  ReportPhoto,
  ReportReview,
  ReportZone,
  Role,
} from './payload-types';
import {
  CorrectiveActionLink,
  Footer,
  Header,
  MetaCell,
  Photo,
  RadarWeb,
  RatingPills,
  SectionTable,
  TrendBars,
  bandOf,
  formatDate,
  formatMarks,
  formatPercentage,
  photoCaption,
  ratingLabel,
  type ImageResolver,
} from './components';

/**
 * The Zone report — `INITIAL_ZONE` and `AFTER_EVIDENCE_ZONE`.
 *
 * One template, not two. §4.2 is explicit that the after-evidence report is "identical to
 * 4.1 … with GOOD evidence **unchanged**", and the only honest way to guarantee a GOOD
 * photo is byte-identical between v1 and v2 is for one piece of code to draw it both
 * times. Two templates that were meant to agree would drift the first time one was
 * touched — and the test that asserts they match would then be testing a coincidence.
 *
 * The `after` flag changes exactly one thing: what fills a nonconformity's right half.
 */
export function ZoneReport({
  payload,
  resolve,
}: {
  payload: ReportPayload;
  resolve: ImageResolver;
}) {
  const zone = payload.zones[0];
  if (!zone) {
    return (
      <>
        <Header title="LEAN 5S — ZONE REPORT" subtitle="Zone-wise assessment" />
        <p>This report has no Zone.</p>
      </>
    );
  }

  const after = payload.kind === 'AFTER_EVIDENCE_ZONE';

  return (
    <>
      <Footer />
      <Header
        title={after ? 'LEAN 5S — AFTER-EVIDENCE ZONE REPORT' : 'LEAN 5S — ZONE REPORT'}
        subtitle="Zone-wise assessment"
      />

      {/* §4.1 item 2: 3 × 3, small grey caps labels over bold values. */}
      <div className="meta-grid">
        <MetaCell label="Company / Unit" value={payload.unit.name} />
        <MetaCell label="Department" value={zone.departmentName ?? '—'} />
        {/* Named as the summary names it: "Zone 1 — Press Shop", the auditor's own words. */}
        <MetaCell label="Zone" value={reportZoneLabel(zone)} />
        <MetaCell label="Audit date" value={formatDate(zone.auditDate)} />
        <MetaCell label="Auditor name" value={`${zone.auditorName} (${zone.auditorLoginId})`} />
        <MetaCell label="Zone leader" value={zone.zoneLeaderName ?? '—'} />
        <MetaCell label="Marks" value={formatMarks(zone.totals.rawScore, zone.totals.maxScore)} />
        <MetaCell label="Percentage" value={formatPercentage(zone.totals.scorePercentage)} />
        <MetaCell label="Rating" value={ratingLabel(payload, zone.totals.scorePercentage)} />
      </div>

      <h2 className="section-title">S-wise scoring</h2>
      <SectionTable sections={zone.sections} bands={payload.bands} />
      {/* The colour key sits under the table whose percentages it colours. */}
      <RatingPills bands={payload.bands} />

      {/* §4.1 item 4: the web, with the AUDITOR VERIFICATION box to its left. */}
      <div className="web-row">
        <div className="verification">
          <h2 className="section-title">Auditor verification</h2>
          {payload.audit?.selfieObjectKey ? (
            <SelfieImage objectKey={payload.audit.selfieObjectKey} resolve={resolve} />
          ) : (
            <div className="redacted">No selfie on record</div>
          )}
          <div className="caption">{zone.auditorName}</div>
          {/* R-72: who faced the audit; absent on an audit from before it was asked. */}
          {zone.auditeeName || zone.auditeePhotoObjectKey ? (
            <>
              <h2 className="section-title">Auditee</h2>
              {zone.auditeePhotoObjectKey ? (
                <SelfieImage objectKey={zone.auditeePhotoObjectKey} resolve={resolve} />
              ) : null}
              <div className="caption">{zone.auditeeName ?? '—'}</div>
            </>
          ) : null}
        </div>
        <div className="radar-box">
          <h2 className="section-title">5S performance web</h2>
          <RadarWeb sections={zone.sections} bands={payload.bands} brand={payload.brand} size={220} />
          <div className="caption">
            Each S shows achieved marks / applicable maximum; polygon uses percentage.
          </div>
        </div>
      </div>

      <ZoneTrend zone={zone} payload={payload} />

      {/* The checklist opens its own page, so its first rows never trail page 1 — or follows
          the trend, which opens page 2 itself. */}
      <h2 className={`section-title ${zone.history?.length ? '' : 'page-break'}`}>
        Checklist — responses and marks
      </h2>
      <ChecklistTable zone={zone} payload={payload} />

      {zone.good.length > 0 ? (
        <>
          <h2 className="section-title">Good evidence</h2>
          {/* §4.1: two per row, side by side. Identical in v1 and v2 (§4.2). */}
          <div className="good-grid">
            {zone.good.map((photo) => (
              <GoodPhotoCard key={photo.evidenceId} photo={photo} resolve={resolve} />
            ))}
          </div>
        </>
      ) : null}

      {zone.nonconformities.length > 0 ? (
        <>
          <h2 className="section-title">Nonconformities</h2>
          {zone.nonconformities.map((item) => (
            <NonconformityRow
              key={item.evidenceId}
              item={item}
              resolve={resolve}
              after={after}
            />
          ))}
        </>
      ) : null}

      {/* R-91: a Nonconformity summary photo linked to no question; it raised no action. */}
      {(zone.summaryNonconformities ?? []).length > 0 ? (
        <>
          <h2 className="section-title">Nonconformity summary photo</h2>
          <div className="good-grid">
            {zone.summaryNonconformities!.map((photo) => (
              <div key={photo.evidenceId} className="photo-card">
                <Photo photo={photo} resolve={resolve} />
                <div className="photo-caption">
                  <span className="badge-nc">!</span> {photoCaption(photo)}
                </div>
                {photo.remark ? <div className="photo-remark">{photo.remark}</div> : null}
              </div>
            ))}
          </div>
        </>
      ) : null}

      {/*
        R-38: after the photo evidence, the auditor's overall remark and then their overall
        corrective-action suggestions — what the auditor found that no photograph shows.
      */}
      {zone.zoneRemark ? (
        <>
          <h2 className="section-title">Auditor's overall remark</h2>
          <div className="zone-remark">{zone.zoneRemark}</div>
        </>
      ) : null}

      {/* R-79: the closing question, answered in words. Absent before it, so nothing prints. */}
      {zone.previousNcsAnswer ? (
        <>
          <h2 className="section-title">Are the earlier NCs closed by the Zone Leader?</h2>
          <div className="zone-remark">{zone.previousNcsAnswer}</div>
        </>
      ) : null}

      {/* Absent on a payload frozen before R-38, which renders as it was issued. */}
      {(zone.overallActions ?? []).length > 0 ? (
        <>
          <h2 className="section-title">Overall corrective action suggestions</h2>
          {zone.overallActions.map((action) => (
            <OverallActionRow
              key={action.correctiveActionId}
              action={action}
              resolve={resolve}
              after={after}
            />
          ))}
        </>
      ) : null}

      {after && payload.closure ? <ClosureSummary payload={payload} /> : null}

      <div className="footnote">
        NA is excluded from the applicable maximum. After-improvement evidence is managed
        separately and does not change these marks.
      </div>

      {/* Pages for the Zone's display board, printed on their own. */}
      {after ? <BeforeAfterBoard zone={zone} resolve={resolve} /> : null}
      <ScoreBoard zone={zone} payload={payload} />
    </>
  );
}

/** "This audit and the five before it": a short table of the scores, and their chart. */
function ZoneTrend({ zone, payload }: { zone: ReportZone; payload: ReportPayload }) {
  const history = zone.history ?? [];
  if (history.length === 0) return null;
  return (
    <div className="avoid-break page-break">
      <h2 className="section-title">Score trend — last {history.length} audits of this zone</h2>
      <div className="trend-row">
        <table className="trend-table">
          <thead>
            <tr>
              <th>Audit date</th>
              <th className="centre">Marks</th>
              <th className="centre">%</th>
            </tr>
          </thead>
          <tbody>
            {history.map((point) => {
              const band = bandOf(payload.bands, point.scorePercentage);
              return (
                <tr key={point.auditZoneId}>
                  <td>
                    {formatDate(point.auditDate)}
                    {point.auditZoneId === zone.auditZoneId ? ' (this audit)' : ''}
                  </td>
                  <td className="centre">{formatMarks(point.rawScore, point.maxScore)}</td>
                  <td className={`centre ${band ? `tint-${band.token}` : 'na'}`}>
                    {formatPercentage(point.scorePercentage)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="trend-chart">
          <TrendBars
            points={history.map((point) => ({ label: formatDate(point.auditDate), pct: point.scorePercentage }))}
            bands={payload.bands}
            brand={payload.brand}
            width={380}
            // As tall as the table of six audits; a shorter table stretches to the chart.
            height={Math.max(130, 16 + 31 * history.length)}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * The display-board page of before and after photographs: each closed finding that has an
 * after photo, side by side, and nothing else — no question numbers, no links. It is
 * printed and pinned up at the Zone, where a check point number means nothing.
 */
function BeforeAfterBoard({ zone, resolve }: { zone: ReportZone; resolve: ImageResolver }) {
  const pairs = zone.nonconformities.flatMap((item) => {
    const afterPhoto = item.outcome?.verified ? item.outcome.afterPhoto : null;
    return afterPhoto && item.objectKey && afterPhoto.objectKey ? [{ before: item, after: afterPhoto }] : [];
  });
  if (pairs.length === 0) return null;
  return (
    <>
      <div className="page-break" />
      <Header title="LEAN 5S — BEFORE & AFTER" subtitle={reportZoneLabel(zone)} />
      {pairs.map(({ before, after }) => (
        <div className="board-pair" key={before.evidenceId}>
          <div className="photo-card">
            <div className="board-label">BEFORE</div>
            <Photo photo={before} resolve={resolve} />
            <div className="photo-remark">{formatDate(before.capturedAt)}</div>
          </div>
          <div className="photo-card">
            <div className="board-label">AFTER</div>
            <Photo photo={after} resolve={resolve} />
            <div className="photo-remark">{formatDate(after.capturedAt)}</div>
          </div>
        </div>
      ))}
    </>
  );
}

/** The display-board page of the Zone's score: its month-wise trend, large, and nothing else. */
function ScoreBoard({ zone, payload }: { zone: ReportZone; payload: ReportPayload }) {
  if (!zone.scored) return null;
  const months = zone.monthly ?? [];
  return (
    <>
      {months.length > 0 ? (
        <>
          {/* No banner: the board page is pinned up at the Zone, and is all chart. */}
          <div className="page-break" />
          <div className="meta-grid">
            <MetaCell label="Zone" value={reportZoneLabel(zone)} />
            <MetaCell label="Audit date" value={formatDate(zone.auditDate)} />
            <MetaCell label="Score" value={`${formatPercentage(zone.totals.scorePercentage)} · ${ratingLabel(payload, zone.totals.scorePercentage)}`} />
          </div>
          <h2 className="section-title">Score trend — month-wise</h2>
          <TrendBars
            // The middle of the month, so the IST formatter cannot slip into its neighbour.
            points={months.map((entry) => ({ label: formatMonthYear(`${entry.month}-15T06:00:00Z`), pct: entry.scorePercentage }))}
            bands={payload.bands}
            brand={payload.brand}
            width={680}
            height={320}
            axes={{ x: 'Month', y: 'Score %' }}
          />
          <RatingPills bands={payload.bands} />
        </>
      ) : null}
      <SectionHistoryTable zone={zone} payload={payload} />
    </>
  );
}

/**
 * The report's last page: the Zone's S-wise score in each of its last six audits, then the
 * NCs those audits raised in each S and how many of them are closed. Absent on a payload
 * frozen before the history carried S-wise scores.
 */
function SectionHistoryTable({ zone, payload }: { zone: ReportZone; payload: ReportPayload }) {
  const history = zone.history ?? [];
  if (history.length === 0 || history.some((point) => !point.sections || !point.ncs)) return null;
  const ncsOf = (section: SSection) =>
    history.reduce(
      (sum, point) => {
        const row = point.ncs!.find((count) => count.section === section);
        return { raised: sum.raised + (row?.raised ?? 0), closed: sum.closed + (row?.closed ?? 0) };
      },
      { raised: 0, closed: 0 },
    );
  const shown = sectionsPresent(history.map((point) => point.sections));
  const total = shown.map(ncsOf).reduce(
    (sum, row) => ({ raised: sum.raised + row.raised, closed: sum.closed + row.closed }),
    { raised: 0, closed: 0 },
  );
  const pctCell = (key: string, pct: number | null) => {
    const band = bandOf(payload.bands, pct);
    return (
      <td key={key} className={`centre ${band ? `tint-${band.token}` : 'na'}`}>
        {formatPercentage(pct)}
      </td>
    );
  };
  return (
    <>
      <div className="page-break" />
      <h2 className="section-title">S-wise score — last {history.length} audits</h2>
      <table>
        <thead>
          <tr>
            <th rowSpan={2}>Zone</th>
            <th rowSpan={2}>S</th>
            {history.map((point) => (
              <th key={point.auditZoneId} rowSpan={2} className="centre">
                {formatDate(point.auditDate)}
              </th>
            ))}
            <th colSpan={2} className="centre">
              NCs
            </th>
          </tr>
          <tr>
            <th className="centre">Raised</th>
            <th className="centre">Closed</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((section, index) => {
            const ncs = ncsOf(section);
            return (
              <tr key={section}>
                {index === 0 ? <td rowSpan={shown.length + 1}>{reportZoneLabel(zone)}</td> : null}
                <td>{S_SECTION_SHORT_LABELS[section]}</td>
                {history.map((point) =>
                  pctCell(point.auditZoneId, point.sections!.find((entry) => entry.section === section)?.pct ?? null),
                )}
                <td className="centre">{ncs.raised}</td>
                <td className="centre">{ncs.closed}</td>
              </tr>
            );
          })}
          <tr className="total-row">
            <td>Overall</td>
            {history.map((point) => pctCell(point.auditZoneId, point.scorePercentage))}
            <td className="centre">{total.raised}</td>
            <td className="centre">{total.closed}</td>
          </tr>
        </tbody>
      </table>
      <div className="caption">NCs are counted over the audits shown; closed means the closure is verified.</div>
    </>
  );
}

function SelfieImage({ objectKey, resolve }: { objectKey: string; resolve: ImageResolver }) {
  const source = resolve(objectKey);
  return source ? (
    <img className="selfie" src={source} alt="" />
  ) : (
    <div className="redacted">Photo removed</div>
  );
}

/**
 * §4.1 item 6: `Sr. | Check Point | Response | Marks`, each section opening with a panel
 * header row carrying its subtotal — tinted by that section's own band, the same rule the
 * S-wise table and the Zone-wise matrix use — and the optional per-question remark as a
 * second, smaller line under the question text.
 */
function ChecklistTable({ zone, payload }: { zone: ReportZone; payload: ReportPayload }) {
  return (
    <table>
      <thead>
        <tr>
          <th style={{ width: '8%' }}>Sr.</th>
          <th>Check point</th>
          <th style={{ width: '22%' }}>Response</th>
          <th style={{ width: '10%' }} className="centre">
            Marks
          </th>
        </tr>
      </thead>
      <tbody>
        {S_SECTION_ORDER.map((section) => {
          const score = zone.sections.find((entry) => entry.section === section);
          const questions = zone.questions.filter((question) => question.section === section);
          if (questions.length === 0 && !score) return null;
          const band = bandOf(payload.bands, score?.pct ?? null);
          return [
            <tr className="section-row" key={`head-${section}`}>
              <td colSpan={3}>{sectionLabel(section)}</td>
              <td className={`centre ${band ? `band-${band.token}` : 'na'}`}>
                {formatMarks(score?.raw ?? 0, score?.max ?? 0)}
              </td>
            </tr>,
            ...questions.map((question) => {
              const token = question.value ? payload.responseTokens[question.value] : undefined;
              return (
                <tr key={`q-${question.globalOrder}`}>
                  <td className="centre">{question.globalOrder}</td>
                  <td>
                    {question.text}
                    {question.remark ? <span className="q-remark">{question.remark}</span> : null}
                  </td>
                  <td className={question.value ? `response-${question.value}` : 'na'}>
                    {token?.label ?? '—'}
                  </td>
                  <td className={`centre ${question.value ? `response-${question.value}` : 'na'}`}>
                    {question.value === 'NA' ? 'NA' : (question.marks ?? '—')}
                  </td>
                </tr>
              );
            }),
          ];
        })}
        <tr className="total-row">
          <td colSpan={2}>Zone total</td>
          <td className="num">{formatMarks(zone.totals.rawScore, zone.totals.maxScore)}</td>
          <td
            className={`centre ${
              bandOf(payload.bands, zone.totals.scorePercentage)
                ? `band-${bandOf(payload.bands, zone.totals.scorePercentage)!.token}`
                : 'na'
            }`}
          >
            {formatPercentage(zone.totals.scorePercentage)}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

function GoodPhotoCard({ photo, resolve }: { photo: ReportPhoto; resolve: ImageResolver }) {
  return (
    <div className="photo-card">
      <Photo photo={photo} resolve={resolve} />
      <div className="photo-caption">
        <span className="badge-good">✓ GOOD</span> {photoCaption(photo)}
      </div>
      {photo.remark ? <div className="photo-remark">{photo.remark}</div> : null}
    </div>
  );
}

/**
 * One nonconformity: photo **left-aligned in the left half**, the right half either
 * deliberately empty (initial) or carrying the outcome (after-evidence).
 *
 * The initial report's right half is a light placeholder frame with **no text whatsoever**
 * (§10.3-A / §4.1). That is not a stylistic preference — the sample reports are printed
 * and written on by hand, and a caption there would sit where the after-photo goes.
 */
function NonconformityRow({
  item,
  resolve,
  after,
}: {
  item: ReportNonconformity;
  resolve: ImageResolver;
  after: boolean;
}) {
  return (
    <div className="nc-row">
      <div className="photo-card">
        <Photo photo={item} resolve={resolve} />
        <div className="photo-caption">
          <span className="badge-nc">!</span> {photoCaption(item)}
        </div>
        {item.remark ? <div className="photo-remark">{item.remark}</div> : null}
        {item.correctiveActionUrl ? (
          <CorrectiveActionLink url={item.correctiveActionUrl} />
        ) : null}
      </div>
      {after ? <Outcome item={item} resolve={resolve} /> : <div className="nc-placeholder" />}
    </div>
  );
}

/**
 * R-38: one overall suggestion, laid out as a nonconformity is — the suggestion and its link
 * on the left where the photo would be, the right half reserved (initial) or answered
 * (after-evidence) by the same rule, so a reader learns one layout, not two.
 */
function OverallActionRow({
  action,
  resolve,
  after,
}: {
  action: ReportOverallAction;
  resolve: ImageResolver;
  after: boolean;
}) {
  return (
    <div className="nc-row">
      <div className="photo-card">
        <div className="photo-caption">
          <span className="badge-overall">OVERALL {action.suggestionNo}</span>
        </div>
        <div className="overall-text">{action.suggestion}</div>
        {action.correctiveActionUrl ? (
          <CorrectiveActionLink
            url={action.correctiveActionUrl}
            hint="Describe what was done; a photograph is optional. No app or login needed."
          />
        ) : null}
      </div>
      {after ? <Outcome item={action} resolve={resolve} /> : <div className="nc-placeholder" />}
    </div>
  );
}

/**
 * §4.2 / §10.3-B: Option A, Option B, or Pending with the deadline — and R-43's review.
 *
 * A Zone Leader's closure is **closed**, not verified: nobody checked it unless a reviewer
 * approved it, and the row says which. A disapproved answer is not printed; the row says who
 * disapproved it and why, and that a new answer is awaited. `review` is absent from a payload
 * frozen before R-43, and the row then prints no review line at all rather than a guess.
 */
function Outcome({
  item,
  resolve,
}: {
  item: { outcome: ReportOutcome | null; dueAt: string | null; review?: ReportReview | null };
  resolve: ImageResolver;
}) {
  const outcome = item.outcome;
  const review = item.review;
  const due = item.dueAt ? `Due ${formatDate(item.dueAt)}` : 'No deadline set';

  if (!outcome) {
    if (review?.verdict === 'DISAPPROVED') {
      return (
        <div className="nc-answer">
          <div className="photo-caption">
            <span className="badge-disapproved">✕ DISAPPROVED</span>
          </div>
          <div className="photo-remark">{reviewLine(review)}</div>
          {review.comment ? <div className="photo-remark">Reason: {review.comment}</div> : null}
          <div className="photo-remark">Awaiting a new answer. {due}</div>
        </div>
      );
    }
    return (
      <div className="nc-answer">
        <div className="photo-caption">
          <span className="badge-pending">PENDING</span>
        </div>
        <div className="photo-remark">{due}</div>
      </div>
    );
  }

  if (outcome.option === 'NOT_POSSIBLE') {
    return (
      <div className="nc-answer">
        <div className="photo-caption">
          <span className="badge-not-possible">NOT POSSIBLE</span>
        </div>
        <div className="photo-remark">{outcome.explanation}</div>
        <div className="photo-remark">
          {outcome.submittedByName} · {formatDate(outcome.submittedAt)}
          {review === undefined && outcome.verified ? ' · ✓ Accepted' : ''}
        </div>
        {review === undefined ? null : (
          <div className="photo-remark">
            {review?.verdict === 'APPROVED' ? `✓ ${reviewLine(review)}` : 'Awaiting review'}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="nc-answer">
      {outcome.afterPhoto ? <Photo photo={outcome.afterPhoto} resolve={resolve} /> : null}
      <div className="photo-caption">
        {/* An overall action may be answered without a photograph (R-38). */}
        {outcome.afterPhoto ? 'AFTER PHOTO' : 'ACTION TAKEN'}
        {outcome.verified ? <span className="badge-verified"> ✓ CLOSED</span> : null}
      </div>
      <div className="photo-remark">
        Submitted by {outcome.submittedByName} · {formatDate(outcome.submittedAt)}
      </div>
      {outcome.description ? <div className="photo-remark">{outcome.description}</div> : null}
      {review === undefined ? null : (
        <div className="photo-remark">
          {review?.verdict === 'APPROVED' ? `✓ ${reviewLine(review)}` : 'Not reviewed'}
        </div>
      )}
    </div>
  );
}

const REVIEWER_ROLE: Partial<Record<Role, string>> = {
  SUPER_ADMIN: 'Super Admin',
  COORDINATOR: 'Coordinator',
};

/** "Approved by Asha Patil (Coordinator), 3 Oct 2026". */
function reviewLine(review: ReportReview): string {
  const verb = review.verdict === 'APPROVED' ? 'Approved' : 'Disapproved';
  const role = review.reviewerRole ? REVIEWER_ROLE[review.reviewerRole] : undefined;
  const who = review.reviewerName ?? 'a reviewer';
  return `${verb} by ${who}${role ? ` (${role})` : ''}, ${formatDate(review.reviewedAt)}`;
}

function ClosureSummary({ payload }: { payload: ReportPayload }) {
  const closure = payload.closure!;
  return (
    <>
      <h2 className="section-title">Closure summary</h2>
      <div className="closure-grid">
        <MetaCell label="Nonconformities" value={String(closure.nonconformities)} />
        <MetaCell label="Closed" value={String(closure.closed)} />
        <MetaCell label="Not possible" value={String(closure.notPossible)} />
        <MetaCell label="Open" value={String(closure.open)} />
        {/* A rate, not a score: no band to agree with, so it rounds (D15 covers scores only). */}
        <MetaCell
          label="Closure rate"
          value={closure.closureRatePercentage === null ? 'N/A' : `${closure.closureRatePercentage.toFixed(1)}%`}
        />
      </div>
      {closure.averageClosureHours !== null ? (
        <div className="caption">
          Average closure time: {(closure.averageClosureHours / 24).toFixed(1)} days.
        </div>
      ) : null}
    </>
  );
}

/** Exported for the layout tests, which assert the §4.1 labels rather than the markup. */
export const ZONE_SECTION_LABELS = S_SECTION_LABELS;
