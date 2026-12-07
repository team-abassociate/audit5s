import { useRef, useState } from 'react';
import { Check, Download, Undo2, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { KAIZEN_MAX_REOPENS } from '@audit5s/contracts';
import type { KaizenDetail, KaizenExport, KaizenPhoto, KaizenReviewDecision } from '@audit5s/contracts';
import { firstYearSaving, formatDate, formatDateTime, formatRupees, kaizenPlace, uuidv7 } from '@audit5s/domain';
import { Button, ErrorNotice, Field, SidePanel, Spinner, StatusChip } from '@/components/ui';
import { KAIZEN_TONE } from '@/components/Status';
import { api } from '@/lib/api';
import { KAIZEN_PARAMETER_LABEL, KAIZEN_STATUS_LABEL, KAIZEN_WASTE_LABEL, roleLabel } from '@/lib/labels';
import { useFollowItemUnit } from '@/lib/scope';
import { useSession } from '@/lib/session';
import { savePdf } from '@/features/reports/report-pdf';

/**
 * One Kaizen beside its list (§4.4): the sheet top to bottom with before and after side by
 * side, every review with its reason, the Coordinator's Review, and the Kaizen Sheet PDF.
 * Opened by `?kaizen=<id>`, so it can be linked and Back closes it.
 */
export function KaizenPanel({ kaizenId, onClose }: { kaizenId: string | null; onClose: () => void }) {
  const detail = useQuery({
    queryKey: ['kaizen', kaizenId],
    queryFn: () => api.get<KaizenDetail>(`/kaizens/${kaizenId}`),
    enabled: kaizenId !== null,
  });
  const kaizen = detail.data;
  useFollowItemUnit(kaizenId, kaizen?.id === kaizenId ? kaizen.unitId : undefined);

  return (
    <SidePanel
      open={kaizenId !== null}
      title={kaizen?.kaizenNo ?? 'Kaizen'}
      subtitle={kaizen ? [kaizenPlace(kaizen), kaizen.authorName].filter(Boolean).join(' · ') : undefined}
      onClose={onClose}
    >
      {detail.isLoading && <Spinner />}
      {detail.error && <ErrorNotice error={detail.error} missing="This Kaizen doesn't exist, or is outside your Units." />}
      {kaizen && <KaizenSheet key={kaizen.id} kaizen={kaizen} />}
    </SidePanel>
  );
}

function KaizenSheet({ kaizen }: { kaizen: KaizenDetail }) {
  const rows: [string, string | null][] = [
    ['Machine', kaizen.machine],
    ['Line / area', kaizen.lineArea],
    ['Department', kaizen.departmentLabel],
    ['Implemented on', kaizen.implementedOn ? formatDate(kaizen.implementedOn) : null],
    ['Team members', kaizen.teamMembers],
    ['Target', kaizen.target],
    ['Target date', kaizen.targetDate ? formatDate(kaizen.targetDate) : null],
    ['Problem [5W1H]', kaizen.problem5w1h],
    ['Root cause [4M]', kaizen.rootCause4m],
    ['Analysis [7 QC tools]', kaizen.analysis7qc],
    ['Countermeasure', kaizen.countermeasure],
    ['Waste attacked', kaizen.wastes.length ? kaizen.wastes.map((w) => KAIZEN_WASTE_LABEL[w]).join(', ') : null],
    ['Parameters', kaizen.parameters.length ? kaizen.parameters.map((p) => KAIZEN_PARAMETER_LABEL[p]).join(', ') : null],
    ['Horizontal deployment', kaizen.horizontalDeployment === null ? null : kaizen.horizontalDeployment ? 'Yes' : 'No'],
    ['Benefits / results', kaizen.benefits],
    ['Annual saving', kaizen.annualSaving === null ? null : formatRupees(kaizen.annualSaving)],
    ['Cost to implement', kaizen.implementationCost === null ? null : formatRupees(kaizen.implementationCost)],
    [
      'Saving in the first year',
      kaizen.annualSaving === null
        ? null
        : `${formatRupees(firstYearSaving(kaizen.annualSaving, kaizen.implementationCost))} (annual saving − cost of implementation)`,
    ],
    ['Saving from the second year on', kaizen.annualSaving === null ? null : `${formatRupees(kaizen.annualSaving)} a year (the cost is paid once)`],
    ['How the saving was worked out', kaizen.savingCalc?.working ?? null],
    ['Idea given by', kaizen.ideaBy],
    ['Implemented by', kaizen.implementedBy],
    ['Submitted', kaizen.submittedAt ? formatDateTime(kaizen.submittedAt) : null],
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <StatusChip kind="kaizen" status={kaizen.status} />
      </div>
      <p className="text-lg font-bold text-ink">{kaizen.theme ?? '—'}</p>

      <div className="gb-kz-photos">
        <PhotoBox label="Before" photo={kaizen.beforePhoto} />
        <PhotoBox label="After" photo={kaizen.afterPhoto} />
      </div>

      <dl className="grid grid-cols-[10rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
        {rows
          .filter((row): row is [string, string] => Boolean(row[1]))
          .map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-ink-2">{label}</dt>
              <dd className="whitespace-pre-wrap text-ink">{value}</dd>
            </div>
          ))}
      </dl>

      <div className="space-y-2">
        <p className="gb-label">Reviews ({kaizen.reviews.length})</p>
        {kaizen.reviews.length === 0 && <p className="text-sm text-ink-2">Not reviewed yet.</p>}
        {kaizen.reviews.map((review) => (
          <div key={review.id} className="border border-rule-soft p-3 text-sm">
            <p className="text-ink">
              <b>{KAIZEN_STATUS_LABEL[review.decision]}</b> by {review.reviewerName} ({roleLabel(review.reviewerRole)}) ·{' '}
              <span className="gb-data">{formatDateTime(review.createdAt)}</span>
            </p>
            {review.comment && <p className="mt-1 whitespace-pre-wrap text-ink-2">{review.comment}</p>}
          </div>
        ))}
      </div>

      <Sustain kaizen={kaizen} />
      <AuthorActions kaizen={kaizen} />
      <Review kaizen={kaizen} />
      {kaizen.status !== 'DRAFT' && <ExportButton kaizen={kaizen} />}
    </div>
  );
}

/** The photo, its server URL short-lived (≤ 5 min); a missing one is the hatch, never blank. */
function PhotoBox({ label, photo }: { label: string; photo: KaizenPhoto | null }) {
  return (
    <figure className="m-0 space-y-1">
      <figcaption className="gb-label">{photo ? label : `${label} · none`}</figcaption>
      <div className={photo ? 'gb-kz-photo' : 'gb-kz-photo gb-na'}>
        {photo?.viewUrl ? <img src={photo.viewUrl} alt={`${label} photograph`} /> : null}
      </div>
    </figure>
  );
}

/**
 * The author's way back into the form: a draft carried on, a Kaizen sent back fixed, or one
 * awaiting review or approved taken back to edit (R-94, at most twice; reviewed again).
 */
function AuthorActions({ kaizen }: { kaizen: KaizenDetail }) {
  const { can, user } = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const reopen = useMutation({
    mutationFn: () => api.post<KaizenDetail>(`/kaizens/${kaizen.id}/reopen`, undefined, uuidv7()),
    onSuccess: (detail) => {
      // The form reads this entry: it must already say DRAFT, or the form sends the author away.
      queryClient.setQueryData(['kaizen', kaizen.id], detail);
      void queryClient.invalidateQueries({ queryKey: ['kaizens'] });
      void navigate({ to: '/kaizen/edit/$kaizenId', params: { kaizenId: kaizen.id } });
    },
  });
  if (!can('kaizen', 'create') || kaizen.authorUserId !== user?.id) return null;
  if (kaizen.status === 'SUBMITTED' || kaizen.status === 'APPROVED') {
    const left = KAIZEN_MAX_REOPENS - kaizen.reopenCount;
    if (left <= 0) {
      return (
        <p className="text-sm text-ink-2">Edited twice after submitting, so it cannot be edited again.</p>
      );
    }
    return (
      <div className="space-y-1">
        <Button variant="secondary" disabled={reopen.isPending} onClick={() => reopen.mutate()}>
          {reopen.isPending ? 'Opening…' : `Edit Kaizen (${left} ${left === 1 ? 'edit' : 'edits'} left)`}
        </Button>
        <p className="text-sm text-ink-2">
          {kaizen.status === 'APPROVED'
            ? 'Found a mistake? Edit it and submit again. It is approved already: after you resubmit, it goes back to your Coordinator to approve again.'
            : 'Found a mistake? Edit it and submit again. Your Coordinator sees it once you resubmit.'}
        </p>
        {reopen.error ? <ErrorNotice error={reopen.error} /> : null}
      </div>
    );
  }
  if (kaizen.status !== 'DRAFT' && kaizen.status !== 'SENT_BACK') return null;
  return (
    <Link to="/kaizen/edit/$kaizenId" params={{ kaizenId: kaizen.id }} className="gb-btn gb-btn--primary">
      {kaizen.status === 'DRAFT' ? 'Continue draft' : 'Edit & resubmit'}
    </Link>
  );
}

const DECISIONS: { value: KaizenReviewDecision; label: string; Icon: typeof Check }[] = [
  { value: 'APPROVED', label: 'Approve', Icon: Check },
  { value: 'SENT_BACK', label: 'Send back', Icon: Undo2 },
  { value: 'REJECTED', label: 'Reject', Icon: X },
];
const ICON = { size: 15, strokeWidth: 2.25, 'aria-hidden': true } as const;

/** A Coordinator's decision on a SUBMITTED Kaizen. A reason is required to send back or reject. */
function Review({ kaizen }: { kaizen: KaizenDetail }) {
  const { can } = useSession();
  const queryClient = useQueryClient();
  const [decision, setDecision] = useState<KaizenReviewDecision | null>(null);
  const [comment, setComment] = useState('');
  const [missing, setMissing] = useState(false);
  // One Idempotency-Key per decision: a retry of the same body replays it, and a changed
  // decision or reason gets a new key (the server refuses a key reused with another body).
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const review = useMutation({
    mutationFn: () => {
      const body = { decision, comment: comment.trim() || null };
      const json = JSON.stringify(body);
      if (attempt.current?.body !== json) attempt.current = { body: json, key: crypto.randomUUID() };
      return api.post(`/kaizens/${kaizen.id}/review`, body, attempt.current.key);
    },
    onSuccess: async () => {
      attempt.current = null;
      setDecision(null);
      setComment('');
      await queryClient.invalidateQueries({ queryKey: ['kaizen', kaizen.id] });
      await queryClient.invalidateQueries({ queryKey: ['kaizens'] });
      await queryClient.invalidateQueries({ queryKey: ['kaizen-dashboard'] });
    },
  });

  if (!can('kaizen', 'review') || kaizen.status !== 'SUBMITTED') return null;
  const needsReason = decision === 'SENT_BACK' || decision === 'REJECTED';

  return (
    <div className="space-y-3 border border-rule-soft p-3">
      <p className="gb-label">Review</p>
      <div className="flex flex-wrap gap-2">
        {DECISIONS.map((option) => (
          <Button
            key={option.value}
            variant="secondary"
            className={`inline-flex items-center gap-1.5 gb-tone--${KAIZEN_TONE[option.value]}`}
            aria-pressed={decision === option.value}
            onClick={() => {
              setDecision(option.value);
              setMissing(false);
            }}
          >
            <option.Icon {...ICON} />
            {option.label}
          </Button>
        ))}
      </div>
      {decision && (
        <>
          <Field
            label={needsReason ? 'Reason' : 'Comment'}
            hint={needsReason ? 'The Zone Leader reads this on their phone.' : 'Optional.'}
            {...(missing ? { error: 'A reason is required to send back or reject a Kaizen.' } : {})}
          >
            <textarea className="gb-input" rows={3} maxLength={2000} value={comment} onChange={(event) => setComment(event.target.value)} />
          </Field>
          <ErrorNotice error={review.error} />
          <Button
            variant="secondary"
            className={`inline-flex items-center gap-1.5 gb-tone--${KAIZEN_TONE[decision]}`}
            disabled={review.isPending}
            onClick={() => {
              if (needsReason && !comment.trim()) setMissing(true);
              else review.mutate();
            }}
          >
            {(() => {
              const chosen = DECISIONS.find((option) => option.value === decision)!;
              return review.isPending ? 'Saving…' : <><chosen.Icon {...ICON} />Confirm: {chosen.label}</>;
            })()}
          </Button>
        </>
      )}
    </div>
  );
}

/**
 * R-69: an approved Kaizen's 30/60/90-day checks, and the Coordinator's record of the one
 * that is due. Green is Approved's alone (R-48(h)), so "still in place" stays in ink.
 */
function Sustain({ kaizen }: { kaizen: KaizenDetail }) {
  const { can } = useSession();
  const queryClient = useQueryClient();
  const [inPlace, setInPlace] = useState<boolean | null>(null);
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState(false);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const next = kaizen.nextSustainCheck;
  const record = useMutation({
    mutationFn: () => {
      const body = { dayMark: next!.dayMark, inPlace, note: note.trim() || null };
      const json = JSON.stringify(body);
      if (attempt.current?.body !== json) attempt.current = { body: json, key: crypto.randomUUID() };
      return api.post(`/kaizens/${kaizen.id}/sustain-checks`, body, attempt.current.key);
    },
    onSuccess: async () => {
      attempt.current = null;
      setInPlace(null);
      setNote('');
      await queryClient.invalidateQueries({ queryKey: ['kaizen', kaizen.id] });
      await queryClient.invalidateQueries({ queryKey: ['kaizens'] });
      await queryClient.invalidateQueries({ queryKey: ['kaizen-dashboard'] });
    },
  });

  if (kaizen.status !== 'APPROVED') return null;

  return (
    <div className="space-y-2">
      <p className="gb-label">Still in place? · 30, 60 and 90 days after approval</p>
      {kaizen.sustainChecks.map((check) => (
        <div key={check.id} className="border border-rule-soft p-3 text-sm">
          <p className="text-ink">
            <b className={check.inPlace ? undefined : 'gb-tone--crit'}>
              {check.dayMark}-day check: {check.inPlace ? 'still in place' : 'not in place'}
            </b>{' '}
            by {check.checkedByName} · <span className="gb-data">{formatDateTime(check.createdAt)}</span>
          </p>
          {check.note && <p className="mt-1 whitespace-pre-wrap text-ink-2">{check.note}</p>}
        </div>
      ))}
      {next && !next.due && (
        <p className="text-sm text-ink-2">
          Next: the {next.dayMark}-day check, on <span className="gb-data">{formatDate(next.dueOn)}</span>.
        </p>
      )}
      {!next && kaizen.sustainChecks.length > 0 && <p className="text-sm text-ink-2">Every check is done.</p>}
      {next?.due && !can('kaizen', 'review') && (
        <p className="text-sm text-ink-2">
          The {next.dayMark}-day check has been due since <span className="gb-data">{formatDate(next.dueOn)}</span>.
        </p>
      )}
      {next?.due && can('kaizen', 'review') && (
        <div className="space-y-3 border border-rule-soft p-3">
          <p className="text-sm text-ink">
            The <b>{next.dayMark}-day check</b> is due. Look at the Zone: is the improvement still in place?
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" className="inline-flex items-center gap-1.5" aria-pressed={inPlace === true} onClick={() => { setInPlace(true); setMissing(false); }}>
              <Check {...ICON} />
              Still in place
            </Button>
            <Button variant="secondary" className="inline-flex items-center gap-1.5 gb-tone--crit" aria-pressed={inPlace === false} onClick={() => setInPlace(false)}>
              <X {...ICON} />
              Not in place
            </Button>
          </div>
          {inPlace !== null && (
            <>
              <Field
                label={inPlace ? 'Note' : 'What did you find?'}
                hint={inPlace ? 'Optional.' : 'The Zone Leader is told, with this.'}
                {...(missing ? { error: 'Say what you found when it is not in place.' } : {})}
              >
                <textarea className="gb-input" rows={3} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} />
              </Field>
              <ErrorNotice error={record.error} />
              <Button
                variant="secondary"
                className={inPlace ? 'inline-flex items-center gap-1.5' : 'inline-flex items-center gap-1.5 gb-tone--crit'}
                disabled={record.isPending}
                onClick={() => {
                  if (!inPlace && !note.trim()) setMissing(true);
                  else record.mutate();
                }}
              >
                {record.isPending ? 'Saving…' : `Record the ${next.dayMark}-day check`}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** §4.6: the Kaizen Sheet as a PDF — queued, polled until ready, then downloaded. */
function ExportButton({ kaizen }: { kaizen: KaizenDetail }) {
  const exportPdf = useMutation({
    mutationFn: async () => {
      const path = `/kaizens/${kaizen.id}/export`;
      let job = await api.post<KaizenExport>(path);
      for (let tries = 0; job.status === 'QUEUED' && tries < 60; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        job = await api.get<KaizenExport>(`${path}/${job.exportId}`);
      }
      if (job.status !== 'READY' || !job.downloadUrl) throw new Error('The PDF could not be made. Try again.');
      // Fetched and saved under the sheet's own name (R-48(g)), as the 5S reports are.
      const response = await fetch(job.downloadUrl);
      if (!response.ok) throw new Error(`The PDF could not be fetched (HTTP ${response.status}).`);
      savePdf({ bytes: await response.arrayBuffer(), fileName: job.fileName, checksum: 'unchecked' });
    },
  });
  return (
    <div className="space-y-2">
      <ErrorNotice error={exportPdf.error} />
      <Button
        variant="secondary"
        className="inline-flex items-center gap-1.5"
        disabled={exportPdf.isPending}
        onClick={() => exportPdf.mutate()}
      >
        <Download {...ICON} />
        {exportPdf.isPending ? 'Preparing the PDF…' : 'Download Kaizen Sheet (PDF)'}
      </Button>
    </div>
  );
}
