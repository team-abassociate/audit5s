import { useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  KAIZEN_STATUSES,
  type Kaizen,
  type KaizenAnalysis,
  type KaizenDashboard,
  type KaizenDashboardPeriod,
  type KaizenStatus,
  type Page,
} from '@audit5s/contracts';
import { formatAge, formatDate, formatRupees, groupLeaderKaizens, kaizenPlace, zoneDisplayLabel } from '@audit5s/domain';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNotice,
  Field,
  Segmented,
  Select,
  Skeleton,
  Slip,
  StatusChip,
  Table,
  Td,
  Th,
  useRoutedPanel,
} from '@/components/ui';
import { api, fetchAll } from '@/lib/api';
import { KAIZEN_STATUS_LABEL } from '@/lib/labels';
import { useUnitScope } from '@/lib/scope';
import { useSession } from '@/lib/session';
import { KaizenPanel } from './KaizenPanel';
import { FunnelCard, KpiCard, PeopleCard, SustainCard, TopDepartmentsCard, TrendCard } from './visuals';

/**
 * Kaizen in the portal (plans/kaizen-module.md §4.4): Overview, the list with its detail
 * panel, and Analysis. Every read is scoped by the server; the portal's Unit picker only
 * narrows it (`unitId`), never widens it.
 */

/** `&unitId=…` when the portal is on one Unit, nothing for "All Units". */
function useUnitParam(): { ready: boolean; param: string } {
  const scope = useUnitScope();
  return { ready: scope.ready, param: scope.unitId ? `&unitId=${scope.unitId}` : '' };
}

// ------------------------------------------------------------------------------- list

export interface KaizensSearch {
  kaizen?: string;
  status?: KaizenStatus;
}

export function validateKaizensSearch(search: Record<string, unknown>): KaizensSearch {
  const status = search.status;
  return {
    kaizen: typeof search.kaizen === 'string' && search.kaizen !== '' ? search.kaizen : undefined,
    status: typeof status === 'string' && KAIZEN_STATUSES.includes(status as KaizenStatus) ? (status as KaizenStatus) : undefined,
  };
}

const PAGE = 100;

export function KaizensPage() {
  const { can, scope } = useSession();
  // A Super Admin also records Kaizens (R-85), but reads every Unit's, not just their own;
  // so does a Consultant who records them (R-95), for the Units they serve.
  const records = can('kaizen', 'create');
  const author = records && !can('kaizen', 'review') && scope?.role !== 'CONSULTANT';
  const search = useSearch({ strict: false }) as KaizensSearch;
  const navigate = useNavigate();
  const panel = useRoutedPanel('kaizen');
  const unit = useUnitParam();
  const status = search.status;

  const list = useInfiniteQuery({
    queryKey: ['kaizens', 'list', unit.param, status],
    queryFn: ({ pageParam }) =>
      api.get<Page<Kaizen>>(
        `/kaizens?limit=${PAGE}${unit.param}${status ? `&status=${status}` : ''}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: unit.ready,
    placeholderData: keepPreviousData,
  });
  const rows = list.data?.pages.flatMap((page) => page.data) ?? [];
  // R-69: the list as it is filtered, as one .xlsx for a review meeting.
  const register = useMutation({
    mutationFn: async () => {
      const filters = `${unit.param}${status ? `&status=${status}` : ''}`.replace(/^&/, '?');
      const blob = await api.getBlob(`/kaizens/register${filters}`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `Kaizen register ${new Date().toISOString().slice(0, 10)}.xlsx`;
      anchor.click();
      URL.revokeObjectURL(url);
    },
  });

  return (
    <div className="gb-withpanel">
      <Card className="min-w-0">
        {author ? (
          <CardHeader
            title="My Kaizens"
            description="Every Kaizen of yours, newest first, whatever its status. Open one to read it, carry a draft on, or fix one sent back."
            action={
              <Link to="/kaizen/new" className="gb-btn gb-btn--primary">
                + New Kaizen
              </Link>
            }
          />
        ) : (
          <CardHeader
            title="Kaizens"
            description="Every submitted Kaizen in your Units. Open one to read the sheet, review it, or download it as a PDF."
            action={
              records ? (
                <Link to="/kaizen/new" className="gb-btn gb-btn--primary">
                  + New Kaizen
                </Link>
              ) : undefined
            }
          />
        )}
        <div className="gb-filters">
          <Field label="Status">
            <Select
              value={status ?? ''}
              onChange={(event) =>
                void navigate({
                  to: '.',
                  search: ((prev: KaizensSearch) => ({ ...prev, status: (event.target.value || undefined) as KaizensSearch['status'] })) as never,
                  replace: true,
                  resetScroll: false,
                })
              }
            >
              <option value="">Any</option>
              {KAIZEN_STATUSES.filter((value) => records || value !== 'DRAFT').map((value) => (
                <option key={value} value={value}>
                  {KAIZEN_STATUS_LABEL[value]}
                </option>
              ))}
            </Select>
          </Field>
          <Button variant="secondary" className="self-end" disabled={register.isPending} onClick={() => register.mutate()}>
            {register.isPending ? 'Preparing…' : 'Download Excel'}
          </Button>
        </div>
        <ErrorNotice error={register.error} />
        <KaizenRows query={list} rows={rows} openId={panel.id} onOpen={panel.open} empty={status ? 'No Kaizens with this status.' : author ? 'No Kaizens yet. Record your first from New Kaizen.' : 'No Kaizens submitted yet.'} />
        {list.hasNextPage && (
          <div className="p-4">
            <Button variant="secondary" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
              {list.isFetchingNextPage ? 'Loading…' : 'Load more'}
            </Button>
          </div>
        )}
      </Card>
      <KaizenPanel kaizenId={panel.id} onClose={panel.close} />
    </div>
  );
}

function KaizenRows({
  query,
  rows,
  openId,
  onOpen,
  empty,
}: {
  query: { isLoading: boolean; error: unknown; data?: unknown };
  rows: readonly Kaizen[];
  openId: string | null;
  onOpen: (id: string) => void;
  empty: string;
}) {
  if (query.isLoading) return <Skeleton variant="rows" columns={['Kaizen', 'Status', 'Author', 'Saving', 'Submitted']} />;
  if (query.error) {
    return (
      <div className="p-4">
        <ErrorNotice error={query.error} />
      </div>
    );
  }
  if (!query.data) return null;
  if (rows.length === 0) return <EmptyState title={empty} />;
  return (
    <Table>
      <thead>
        <tr>
          <Th>Kaizen</Th>
          <Th>Status</Th>
          <Th>Author · Zone</Th>
          <Th className="text-right">Annual saving</Th>
          <Th>Submitted</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((kaizen) => (
          <tr
            key={kaizen.id}
            className={openId === kaizen.id ? 'gb-row--open cursor-pointer' : 'cursor-pointer'}
            onClick={(event) => {
              if ((event.target as Element).closest('button, a')) return;
              onOpen(kaizen.id);
            }}
          >
            <Td>
              <button type="button" className="gb-rowtoggle" aria-current={openId === kaizen.id ? 'true' : undefined} onClick={() => onOpen(kaizen.id)}>
                {kaizen.theme ?? '—'}
              </button>
              <div className="gb-data text-xs text-muted">{kaizen.kaizenNo}</div>
            </Td>
            <Td>
              <StatusChip kind="kaizen" status={kaizen.status} />
            </Td>
            <Td>
              {kaizen.authorName}
              <div className="text-xs text-muted">{kaizenPlace(kaizen)}</div>
            </Td>
            <Td className="gb-data text-right">{kaizen.annualSaving === null ? '—' : formatRupees(kaizen.annualSaving)}</Td>
            <Td className="gb-data">
              {kaizen.submittedAt ? formatDate(kaizen.submittedAt) : '—'}
              {/* R-69: how long it has waited, and an approved one whose check is due. */}
              {kaizen.status === 'SUBMITTED' && (
                <div className="text-xs text-muted">{waitedFor(kaizen.updatedAt)}</div>
              )}
              {kaizen.nextSustainCheck?.due && (
                <div className="text-xs text-muted">{kaizen.nextSustainCheck.dayMark}-day check due</div>
              )}
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

/** "Waiting 9 days", "Waiting since today": since it was (re)submitted (R-69). */
function waitedFor(since: string): string {
  const age = formatAge(since);
  return age === 'today' ? 'Waiting since today' : `Waiting ${age}`;
}

// --------------------------------------------------------------------------- overview

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The Kaizen overview: the KPI card first (§4.4), one slip only while a review waits, the
 * queue, then Top 3 approved by saving over the last 30 days. A row opens on the list.
 */
export function KaizenOverviewPage() {
  const { can, scope } = useSession();
  // R-95: a Consultant who records Kaizens keeps the reader's overview of their Units.
  const leader = can('kaizen', 'create') && !can('kaizen', 'review') && scope?.role !== 'CONSULTANT';
  return leader ? <LeaderOverview /> : <ReviewerOverview />;
}

/**
 * A Zone Leader's Overview, as on the phone (§4.3): their own counts for the last 30 days,
 * then what needs them (sent back, drafts), what waits on the Coordinator, and what was
 * approved. Counted by `groupLeaderKaizens`, the phone's rule, from `@audit5s/domain`.
 */
function LeaderOverview() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { submitted?: 'new' | 'again' };
  const [now] = useState(() => Date.now());
  const mine = useQuery({
    queryKey: ['kaizens', 'mine'],
    queryFn: () => fetchAll<Kaizen>('/kaizens?mine=true&limit=200'),
  });

  if (mine.isLoading) return <Skeleton variant="tiles" count={4} label="Loading your Kaizens" />;
  if (mine.error) return <ErrorNotice error={mine.error} />;
  const all = mine.data ?? [];
  const { recent, approved, needsFix, drafts, waiting } = groupLeaderKaizens(all, now);
  // Drafts and Kaizens sent back open in the form; anything else opens to read.
  const open = (id: string) => {
    const kaizen = all.find((k) => k.id === id);
    if (kaizen && (kaizen.status === 'DRAFT' || kaizen.status === 'SENT_BACK')) void navigate({ to: '/kaizen/edit/$kaizenId', params: { kaizenId: id } });
    else void navigate({ to: '/kaizen/list', search: { kaizen: id } as never });
  };
  const rows = (list: Kaizen[], empty: string) => (
    <KaizenRows query={mine} rows={list} openId={null} onOpen={open} empty={empty} />
  );
  const newButton = (
    <Link to="/kaizen/new" className="gb-btn gb-btn--primary">
      + New Kaizen
    </Link>
  );

  return (
    <div className="space-y-4">
      {search.submitted ? (
        <Slip
          title={search.submitted === 'again' ? 'Kaizen resubmitted' : 'Kaizen submitted'}
          onDismiss={() => void navigate({ to: '/kaizen', search: {} as never, replace: true })}
        >
          It is with your Coordinator for review.
        </Slip>
      ) : needsFix.length > 0 ? (
        <Slip title={`${needsFix.length} ${needsFix.length === 1 ? 'Kaizen was' : 'Kaizens were'} sent back to you`}>
          Fix and resubmit: they are listed under Needs your fix.
        </Slip>
      ) : null}

      {all.length === 0 ? (
        <EmptyState title="Record your first Kaizen" action={newButton}>
          One improvement: the problem, what you changed, and photos before and after. Your Coordinator reviews it.
        </EmptyState>
      ) : (
        <>
          <Card>
            <CardHeader title="Last 30 days · Now" action={newButton} />
            <div className="gb-kpis p-4">
              <LeaderTile label="Submitted" value={recent.length} context="by you, last 30 days" band="none" />
              <LeaderTile label="Approved" value={approved.length} context="by your Coordinator, last 30 days" band="ok" />
              <LeaderTile label="Waiting" value={waiting.length} context="with your Coordinator" band="warn" />
              <LeaderTile label="Needs your fix" value={needsFix.length} context="sent back to you" band="crit" />
            </div>
          </Card>
          {needsFix.length > 0 ? (
            <Card>
              <CardHeader title="Needs your fix" />
              {rows(needsFix, '')}
            </Card>
          ) : null}
          {drafts.length > 0 ? (
            <Card>
              <CardHeader title="Drafts" />
              {rows(drafts, '')}
            </Card>
          ) : null}
          <Card>
            <CardHeader title="Waiting for review" />
            {rows(waiting, 'Nothing waiting with your Coordinator.')}
          </Card>
          <Card>
            <CardHeader title="Approved · last 30 days" />
            {rows(approved, 'No approved Kaizens in the last 30 days.')}
          </Card>
        </>
      )}
    </div>
  );
}

/** Label, figure (Manrope 600), one line of context, then the band: the board's KPI tile. */
function LeaderTile({ label, value, context, band }: { label: string; value: number; context: string; band: 'ok' | 'warn' | 'crit' | 'none' }) {
  return (
    <div className={`gb-tile gb-kpi gb-${band}`}>
      <span className="gb-label">{label}</span>
      <b className="gb-figure">{value}</b>
      <small>{context}</small>
      <div className={`gb-band gb-band--${band}`} />
    </div>
  );
}

function ReviewerOverview() {
  const { can } = useSession();
  const navigate = useNavigate();
  const unit = useUnitParam();
  const [period, setPeriod] = useState<KaizenDashboardPeriod>('overall');
  const [since] = useState(() => new Date(Date.now() - THIRTY_DAYS_MS).toISOString());

  const dashboard = useQuery({
    queryKey: ['kaizen-dashboard', unit.param, period],
    queryFn: () => api.get<KaizenDashboard>(`/kaizens/dashboard?period=${period}${unit.param}`),
    enabled: unit.ready,
    placeholderData: keepPreviousData,
  });
  const queue = useQuery({
    queryKey: ['kaizens', 'queue', unit.param],
    queryFn: () => api.get<Page<Kaizen>>(`/kaizens?limit=50&status=SUBMITTED${unit.param}`),
    enabled: unit.ready,
  });
  const top = useQuery({
    queryKey: ['kaizens', 'top3', unit.param, since],
    queryFn: () =>
      api.get<Page<Kaizen>>(`/kaizens?limit=3&status=APPROVED&sort=saving&submittedFrom=${encodeURIComponent(since)}${unit.param}`),
    enabled: unit.ready,
  });
  const checks = useQuery({
    queryKey: ['kaizens', 'sustain-due', unit.param],
    queryFn: () => api.get<Page<Kaizen>>(`/kaizens?limit=50&sustainDue=true${unit.param}`),
    enabled: unit.ready,
  });
  const open = (id: string) => void navigate({ to: '/kaizen/list', search: { kaizen: id } as never });
  const waiting = queue.data?.data.length ?? 0;
  // The queue is newest first, so its last row has waited longest.
  const oldest = queue.data?.data.at(-1);

  return (
    <div className="space-y-4">
      {dashboard.error ? <ErrorNotice error={dashboard.error} /> : null}
      {dashboard.data ? <KpiCard kpi={dashboard.data.kpi} period={period} onPeriod={setPeriod} /> : <Skeleton variant="tiles" count={6} label="Loading the Kaizen figures" />}
      {can('kaizen', 'review') && waiting > 0 ? (
        <Slip
          title={`${waiting} ${waiting === 1 ? 'Kaizen waits' : 'Kaizens wait'} for your review${
            oldest && formatAge(oldest.updatedAt) !== 'today' ? `, the oldest ${formatAge(oldest.updatedAt)}` : ''
          }`}
        >
          <Link to="/kaizen/list" search={{ status: 'SUBMITTED' } as never} className="underline">
            Review them
          </Link>
        </Slip>
      ) : null}
      <Card>
        <CardHeader title="Awaiting review" />
        <KaizenRows query={queue} rows={queue.data?.data ?? []} openId={null} onOpen={open} empty="Nothing waiting for review." />
      </Card>
      {can('kaizen', 'review') || (checks.data?.data.length ?? 0) > 0 ? (
        <Card>
          <CardHeader
            title="Checks due"
            description="Approved Kaizens at 30, 60 or 90 days. Look at the Zone and record whether the improvement is still in place."
          />
          <KaizenRows query={checks} rows={checks.data?.data ?? []} openId={null} onOpen={open} empty="No checks due." />
        </Card>
      ) : null}
      <Card>
        <CardHeader title="Top 3 approved by saving" description="Approved Kaizens first submitted in the last 30 days, by annual saving." />
        <KaizenRows query={top} rows={top.data?.data ?? []} openId={null} onOpen={open} empty="No approved Kaizens in the last 30 days." />
      </Card>
    </div>
  );
}

// --------------------------------------------------------------------------- analysis

/**
 * Analysis (§4.4, §4.7): KPI card · funnel · trend on the first row, Top 5 Departments
 * below, then the department-wise / zone-wise table. One period drives the KPI card and the
 * funnel together; the trend is always the last six months.
 */
export function KaizenAnalysisPage() {
  const unit = useUnitParam();
  const [period, setPeriod] = useState<KaizenDashboardPeriod>('overall');
  const [by, setBy] = useState<'department' | 'zone'>('department');

  const dashboard = useQuery({
    queryKey: ['kaizen-dashboard', unit.param, period],
    queryFn: () => api.get<KaizenDashboard>(`/kaizens/dashboard?period=${period}${unit.param}`),
    enabled: unit.ready,
    placeholderData: keepPreviousData,
  });
  const analysis = useQuery({
    queryKey: ['kaizen-analysis', unit.param, by, period],
    queryFn: () => api.get<KaizenAnalysis>(`/kaizens/analysis?by=${by}&period=${period}${unit.param}`),
    enabled: unit.ready,
    placeholderData: keepPreviousData,
  });
  const data = dashboard.data;

  return (
    <div className="space-y-4">
      {dashboard.error ? <ErrorNotice error={dashboard.error} /> : null}
      {data ? (
        <div className="gb-kz-grid">
          <KpiCard kpi={data.kpi} period={period} onPeriod={setPeriod} />
          <FunnelCard funnel={data.funnel} period={period} onPeriod={setPeriod} />
          <TrendCard trend={data.trend} />
          <div className="gb-kz-wide">
            <TopDepartmentsCard months={data.trend.map((month) => month.month)} series={data.topDepartments} />
          </div>
          <div className="gb-kz-two">
            <PeopleCard people={data.people} period={period} onPeriod={setPeriod} />
          </div>
          <SustainCard sustain={data.sustain} />
        </div>
      ) : (
        <Skeleton variant="tiles" count={3} label="Loading the Kaizen dashboard" />
      )}

      <Card>
        <CardHeader
          title={by === 'zone' ? 'By Zone' : 'By department'}
          action={
            <Segmented
              label="Group by"
              options={[
                { value: 'department', label: 'Department' },
                { value: 'zone', label: 'Zone' },
              ]}
              value={by}
              onChange={setBy}
            />
          }
        />
        {analysis.error ? (
          <div className="p-4">
            <ErrorNotice error={analysis.error} />
          </div>
        ) : null}
        {analysis.data && analysis.data.rows.length === 0 ? <EmptyState title="No Kaizens submitted in this period." /> : null}
        {analysis.data && analysis.data.rows.length > 0 ? (
          <Table>
            <thead>
              <tr>
                <Th>{by === 'zone' ? 'Zone' : 'Department'}</Th>
                <Th className="text-right">Total</Th>
                <Th className="text-right">Approved</Th>
                <Th className="text-right">Pending</Th>
                <Th className="text-right">Returned</Th>
                <Th className="text-right">Approved saving</Th>
              </tr>
            </thead>
            <tbody>
              {analysis.data.rows.map((row) => (
                <tr key={row.key}>
                  <Td>{row.zoneCode ? zoneDisplayLabel(row.zoneCode, row.label ?? '') : (row.label ?? (by === 'zone' ? 'No zone' : 'No department'))}</Td>
                  <Td className="gb-data text-right">{row.total}</Td>
                  <Td className="gb-data text-right">{row.approved}</Td>
                  <Td className="gb-data text-right">{row.pending}</Td>
                  <Td className="gb-data text-right">{row.returned}</Td>
                  <Td className="gb-data text-right">{formatRupees(row.approvedSaving)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : null}
      </Card>
    </div>
  );
}
