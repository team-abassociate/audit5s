import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { LogOut, Monitor, Moon, Sun } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import type { NotificationPage } from '@audit5s/contracts';
import { api } from '@/lib/api';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useSession } from '@/lib/session';
import {
  ALL_UNITS,
  rememberScope,
  scopeName,
  useUnitScope,
  validateScopeSearch,
  type ScopeSearch,
  type UnitScope,
} from '@/lib/scope';
import { Button, Combobox, Dialog, DialogActions, Segmented } from '@/components/ui';
import { roleLabel } from '@/lib/labels';

interface NavItem {
  to: string;
  label: string;
  /** The permission that makes this item visible, from the server-resolved scope. */
  resource: string;
  action: string;
  /** Rail section: 1 daily work, 2 setup, 3 records, each under its name (`GROUP_LABEL`). */
  group: 1 | 2 | 3;
  /** Names a screen for the title without a rail entry of its own. */
  hidden?: boolean;
  /** Shown when any of these is held too, for a screen several permissions open. */
  anyOf?: [string, string][];
}

/**
 * Navigation is rendered from the **server-resolved** scope (§8.3): the client never works
 * out what a role may do. Hiding an item is a courtesy, not a control — the API refuses the
 * request regardless.
 */
const NAV: NavItem[] = [
  { to: '/dashboard', label: 'Unit board', resource: 'analytics', action: 'unit_dashboard', group: 1 },
  { to: '/audits', label: 'Audits', resource: 'audit', action: 'read', group: 1 },
  // R-51: the phone's audit capture, in the browser, for whoever may start an audit.
  {
    to: '/conduct',
    label: 'Run an audit',
    resource: 'audit',
    action: 'create_external',
    group: 1,
    anyOf: [
      ['audit', 'create_walk_by'],
      ['audit', 'create_cross'],
    ],
  },
  { to: '/corrective-actions', label: 'Corrective actions', resource: 'corrective_action', action: 'read', group: 1 },
  { to: '/notifications', label: 'Notifications', resource: 'notification', action: 'read', group: 1 },
  { to: '/units', label: 'Units & zones', resource: 'unit', action: 'read', group: 2 },
  { to: '/checklists', label: 'Checklists', resource: 'checklist_template', action: 'read', group: 2 },
  // Beside the catalogue it labels. Hidden from anyone who cannot add one — a read-only
  // list of four sector names is not worth a rail entry.
  { to: '/industries', label: 'Industries', resource: 'industry', action: 'create', group: 2 },
  { to: '/users', label: 'Users', resource: 'user', action: 'read', group: 2 },
  { to: '/analytics', label: 'Analytics', resource: 'analytics', action: 'unit_dashboard', group: 3 },
  { to: '/reports', label: 'Reports', resource: 'report', action: 'read_snapshot', group: 3 },
  { to: '/sync', label: 'Sync health', resource: 'sync_conflict', action: 'read', group: 3 },
  { to: '/audit-log', label: 'Activity log', resource: 'audit_log', action: 'read', group: 3 },
  // Opened from the identity chip, as Profile is from the initials on the phone.
  { to: '/profile', label: 'Profile', resource: 'audit', action: 'read', group: 3, hidden: true },
];

/**
 * Kaizen's rail (plans/kaizen-module.md §4.4). The module is the address: anything under
 * `/kaizen` is Kaizen, so a link or a reload lands in the right one with no stored state.
 */
const KAIZEN_NAV: NavItem[] = [
  { to: '/kaizen', label: 'Kaizen overview', resource: 'kaizen', action: 'read', group: 1 },
  { to: '/kaizen/list', label: 'Kaizens', resource: 'kaizen', action: 'read', group: 1 },
  { to: '/kaizen/analysis', label: 'Kaizen analysis', resource: 'kaizen', action: 'read', group: 1 },
];

/**
 * A Zone Leader's rail (`kaizen:create`), the phone's tabs: Overview · New Kaizen · History.
 * History is the same list, of their own Kaizens; Analysis is the reviewers'.
 */
const KAIZEN_AUTHOR_NAV: NavItem[] = [
  { to: '/kaizen', label: 'Kaizen overview', resource: 'kaizen', action: 'read', group: 1 },
  { to: '/kaizen/new', label: 'New Kaizen', resource: 'kaizen', action: 'create', group: 1 },
  { to: '/kaizen/edit', label: 'Edit Kaizen', resource: 'kaizen', action: 'create', group: 1, hidden: true },
  { to: '/kaizen/list', label: 'My Kaizens', resource: 'kaizen', action: 'read', group: 1 },
];

/**
 * A Super Admin's rail (R-85): they record Kaizens for any Unit, read every Unit's, and set up
 * Units and people without leaving Kaizen.
 */
const KAIZEN_ADMIN_NAV: NavItem[] = [
  { to: '/kaizen', label: 'Kaizen overview', resource: 'kaizen', action: 'read', group: 1 },
  { to: '/kaizen/new', label: 'New Kaizen', resource: 'kaizen', action: 'create', group: 1 },
  { to: '/kaizen/edit', label: 'Edit Kaizen', resource: 'kaizen', action: 'create', group: 1, hidden: true },
  { to: '/kaizen/list', label: 'Kaizens', resource: 'kaizen', action: 'read', group: 1 },
  { to: '/kaizen/analysis', label: 'Kaizen analysis', resource: 'kaizen', action: 'read', group: 1 },
  { to: '/kaizen/units', label: 'Units & zones', resource: 'unit', action: 'read', group: 2 },
  { to: '/kaizen/users', label: 'Users', resource: 'user', action: 'read', group: 2 },
];

/** The rail's group names, sentence case (LEDGER.md rule 5). */
const GROUP_LABEL = { 1: 'Main menu', 2: 'Setup', 3: 'Records' } as const;

const TOPBAR_SLOT_ID = 'gb-topbar-tools';
const MAIN_ID = 'gb-main-content';
const PRODUCT = 'audit5s';

/**
 * Sets `document.title` to "{Screen} · {Unit} · audit5s" (UX audit G1): tabs, history and
 * screen readers can tell the pages apart. `undefined` leaves the title alone.
 */
export function useDocumentTitle(...parts: Array<string | undefined>): void {
  const title = parts[0] === undefined ? undefined : [...parts.filter(Boolean), PRODUCT].join(' · ');
  useEffect(() => {
    if (title !== undefined) document.title = title;
  }, [title]);
}

/**
 * The shell: a fixed 216px rail (a strip with a menu below 60rem) and
 * a topbar. Only the title row is sticky; the scope row under it scrolls away with the page,
 * so a laptop keeps its height for the board (G15).
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { user, scope, signOut, can } = useSession();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const notFound = useRouterState({
    // No screen answered: the router marks the route whose not-found component it renders
    // (`/audits/x` still matches `/audits` as a prefix, so the leaf alone is not enough), or
    // the deepest match is the root or the gate itself.
    select: (s) => {
      const leaf = s.matches.at(-1);
      return (
        s.matches.some((match) => match._notFound || match.status === 'notFound') ||
        !leaf ||
        leaf.routeId === '__root__' ||
        leaf.routeId === '/gated'
      );
    },
  });
  const kaizen = pathname === '/kaizen' || pathname.startsWith('/kaizen/');
  // R-88: a Coordinator records Kaizens and still reviews: the Super Admin's Kaizen items only.
  // R-95: so does a Consultant who records them; their reading of their Units stays.
  const kaizenNav =
    scope?.role === 'SUPER_ADMIN'
      ? KAIZEN_ADMIN_NAV
      : can('kaizen', 'create') && (can('kaizen', 'review') || scope?.role === 'CONSULTANT')
        ? KAIZEN_ADMIN_NAV.filter((item) => item.group === 1)
        : can('kaizen', 'create')
          ? KAIZEN_AUTHOR_NAV
          : KAIZEN_NAV;
  const nav = kaizen ? kaizenNav : NAV;
  const items = nav.filter(
    (item) => (can(item.resource, item.action) || (item.anyOf ?? []).some(([r, a]) => can(r, a))) && !item.hidden,
  );
  // The longest match: `/kaizen` is a prefix of every Kaizen screen.
  const match = (list: NavItem[]) =>
    list.filter((item) => pathname.startsWith(item.to)).sort((a, b) => b.to.length - a.to.length)[0];
  const current = notFound ? undefined : match(items);
  // The screen's name comes from the rail even when the rail hides it from this role.
  const screen = notFound ? undefined : match(nav);
  const title = notFound ? 'Page not found' : (screen?.label ?? '');
  // A screen for one record (`/units/$unitId`) names the tab after that record itself.
  const ownTitle = useRouterState({ select: (s) => Object.keys(s.matches.at(-1)?.params ?? {}).length > 0 });
  const unitScope = useUnitScope();
  useDocumentTitle(ownTitle && !notFound ? undefined : title || undefined, scopeName(unitScope));
  useCanonicalScope(unitScope);

  return (
    <div className="gb-app">
      <a className="gb-skip" href={`#${MAIN_ID}`}>
        Skip to content
      </a>
      <div className="gb-rail">
        <div className="gb-brand">
          <img className="gb-brand-logo" src="/audit5s-logo.png" alt="" width="36" height="36" />
          <span>audit5s</span>
        </div>
        {can('kaizen', 'read') ? <ModuleSwitch kaizen={kaizen} /> : null}
        <Nav items={items} current={current} />
        <div className="gb-railfoot">
          <b>{scope?.organizationWide ? 'Organization-wide' : `${scope?.unitIds.length ?? 0} Unit scope`}</b>
          {roleLabel(scope?.role)}
        </div>
      </div>

      <div className="gb-main">
        <header className="gb-top">
          <div className="gb-top-row">
            <div className="gb-top-title">
              <h1 className="gb-h1">{title}</h1>
              <p className="gb-top-context">{scopeName(unitScope) ?? roleLabel(scope?.role)}</p>
            </div>
            <div className="gb-shell-tools">
              <ThemeSwitch />
              {/* The identity chip opens Profile, as the initials do on the phone. */}
              <Link to="/profile" className="gb-who" title={user ? `${user.fullName} · ${user.loginId} · Profile` : undefined}>
                <div className="gb-av" aria-hidden="true">{initials(user?.fullName)}</div>
                <div>
                  <b>{user?.fullName}</b>
                  <span>{user?.loginId}</span>
                </div>
              </Link>
              <button className="gb-iconbtn" type="button" aria-label="Sign out" title="Sign out" onClick={() => void signOut()}>
                <LogOut strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>
          </div>
        </header>
        {/* The scope row: the portal's Unit (on a screen it filters), then whatever the page
            puts here with <TopbarTools>. It collapses to nothing when both are empty. */}
        <div className="gb-tools">
          <UnitScopePicker scope={unitScope} />
          <div id={TOPBAR_SLOT_ID} className="gb-tools-slot" />
        </div>
        <main id={MAIN_ID} className="gb-page" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}

/** 5S | Kaizen (§4.4): the two modules, for a role that holds both. */
function ModuleSwitch({ kaizen }: { kaizen: boolean }) {
  const navigate = useNavigate();
  const { user } = useSession();
  const [refused, setRefused] = useState(false);
  return (
    <div className="gb-module">
      <Segmented
        label="Module"
        options={[
          { value: '5s', label: '5S' },
          { value: 'kaizen', label: 'Kaizen' },
        ]}
        value={kaizen ? 'kaizen' : '5s'}
        onChange={(module) => {
          // Kaizen is the Super Admin's to grant, person by person (0052).
          if (module === 'kaizen' && !user?.kaizenAccess) return setRefused(true);
          void navigate({ to: module === 'kaizen' ? '/kaizen' : '/' });
        }}
      />
      <NoKaizenAccess open={refused} onClose={() => setRefused(false)} />
    </div>
  );
}

/** What a person not granted Kaizen sees when they reach for it. */
function NoKaizenAccess({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} alert title="You need access to this feature" description="Ask your Super Admin or Coordinator to give you access to Kaizen.">
      <DialogActions>
        <Button onClick={onClose}>OK</Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * The rail's links. Below 60rem the rail is a strip: the daily-work group stays in it, the
 * rest move into "More" (G13), and the strip fades at whichever edge has more to scroll to.
 */
function Nav({ items, current }: { items: NavItem[]; current: NavItem | undefined }) {
  const strip = useRef<HTMLElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  useEffect(() => {
    const element = strip.current;
    if (!element) return;
    const measure = () => {
      const { scrollLeft, scrollWidth, clientWidth } = element;
      setEdges({ start: scrollLeft > 1, end: scrollLeft + clientWidth < scrollWidth - 1 });
    };
    measure();
    element.addEventListener('scroll', measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      element.removeEventListener('scroll', measure);
      observer.disconnect();
    };
  }, [items.length]);

  const fade = [edges.start && 'start', edges.end && 'end'].filter(Boolean).join(' ') || undefined;
  const more = items.filter((item) => item.group !== 1);

  return (
    <>
      <nav ref={strip} className="gb-nav" aria-label="Main" data-fade={fade}>
        {items.map((item, i) => (
          <Fragment key={item.to}>
            {i === 0 || items[i - 1]!.group !== item.group ? (
              <p className={item.group === 1 ? 'gb-nav-group' : 'gb-nav-group gb-nav-more-item'} aria-hidden="true">
                {GROUP_LABEL[item.group]}
              </p>
            ) : null}
            <Link
              to={item.to}
              className={item.group === 1 ? undefined : 'gb-nav-more-item'}
              activeProps={{ 'aria-current': 'page' }}
            >
              {item.label}
              {item.to === '/notifications' ? <UnreadCount /> : null}
            </Link>
          </Fragment>
        ))}
      </nav>
      {more.length > 0 ? <MoreMenu items={more} current={current} /> : null}
    </>
  );
}

/** "More ▾": the setup and records links, on the strip only (CSS hides it on the rail). */
function MoreMenu({ items, current }: { items: NavItem[]; current: NavItem | undefined }) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const inside = current && items.includes(current) ? current : undefined;

  // A navigation closes it, whichever way it happened.
  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={wrap} className="gb-navmore">
      <button
        ref={button}
        type="button"
        className="gb-navmore-btn"
        aria-expanded={open}
        aria-controls={menuId}
        data-current={inside ? '' : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {inside ? inside.label : 'More'} <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <ul id={menuId} className="gb-navmore-list">
          {items.map((item) => (
            <li key={item.to}>
              <Link to={item.to} activeProps={{ 'aria-current': 'page' }}>
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * The portal's one Unit picker (G4, B15). Shown only on a screen the Unit filters; a fixed
 * Unit (a Coordinator's) is a label, not a control.
 */
function UnitScopePicker({ scope }: { scope: UnitScope }) {
  if (scope.mode === undefined || (scope.ready && scope.units.length === 0)) return null;

  if (scope.fixed) {
    return (
      <div className="gb-sel gb-scope">
        <span className="gb-label">Unit</span>
        <b className="gb-scope-fixed">{scope.unit?.name}</b>
      </div>
    );
  }

  const options = [
    ...(scope.allowAll ? [{ id: ALL_UNITS, label: scope.allLabel }] : []),
    ...scope.units
      .map((unit) => ({ id: unit.id, label: unit.name }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];

  return (
    <div className="gb-sel gb-scope">
      <label className="gb-label" htmlFor="gb-scope-unit">
        Unit
      </label>
      <Combobox
        id="gb-scope-unit"
        className="gb-sel-input"
        value={scope.unitId === null ? ALL_UNITS : scope.unitId}
        // Typing reports '' until a name matches; only a real choice moves the scope.
        onChange={(id) => id && scope.setUnit(id)}
        options={options}
        keepOrder
        spellCheck={false}
        placeholder={scope.ready ? 'Search Units…' : 'Loading Units…'}
        disabled={!scope.ready}
      />
    </div>
  );
}

/**
 * Writes the resolved Unit into the URL (replacing, so Back is not polluted), so what is on
 * screen is always what a copied link or a reload shows.
 */
function useCanonicalScope(scope: UnitScope) {
  const navigate = useNavigate();
  const current = useRouterState({
    select: (s) => validateScopeSearch(s.location.search as Record<string, unknown>).unit,
  });
  const { canonical } = scope;
  useEffect(() => {
    if (canonical === undefined) return;
    rememberScope(canonical);
    if (canonical !== current) {
      void navigate({
        to: '.',
        search: ((prev: ScopeSearch) => ({ ...prev, unit: canonical })) as never,
        replace: true,
      });
    }
  }, [canonical, current, navigate]);
}

/** A path nothing answers (E1): inside the shell, saying what was asked for, with a way back. */
export function NotFoundPage() {
  const { can } = useSession();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const board = can('analytics', 'unit_dashboard');
  useDocumentTitle('Page not found');
  return (
    <section className="gb-notfound" aria-labelledby="gb-notfound-h">
      <h2 id="gb-notfound-h">This page does not exist</h2>
      <p>
        Nothing is at <code className="gb-data">{pathname}</code>. The link may be mistyped, or what it
        pointed to may have moved.
      </p>
      <Link className="gb-btn gb-btn--primary" to={board ? '/dashboard' : '/units'}>
        {board ? 'Back to Unit board' : 'Back to Units'}
      </Link>
    </section>
  );
}

/**
 * Renders its children into the topbar. A portal rather than a prop because the selectors
 * belong to the page that owns the queries they filter, and the topbar belongs to the shell.
 */
export function TopbarTools({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById(TOPBAR_SLOT_ID)), []);
  return slot ? createPortal(children, slot) : null;
}

/**
 * The theme follows the device until someone picks light or dark here; the choice is
 * remembered per browser (LEDGER.md, Themes). `theme-init.js` applies it before first paint.
 */
const MODES = ['system', 'light', 'dark'] as const;
const THEME_KEY = 'audit5s-theme';
const THEME_LABEL = { system: 'follows this device', light: 'light', dark: 'dark' } as const;
const THEME_ICON = { system: Monitor, light: Sun, dark: Moon } as const;

function ThemeSwitch() {
  const [mode, setMode] = useState<(typeof MODES)[number]>(() => {
    try {
      const stored = localStorage.getItem(THEME_KEY);
      return MODES.find((m) => m === stored) ?? 'system';
    } catch {
      return 'system';
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (mode === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', mode);
    try {
      if (mode === 'system') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, mode);
    } catch {
      // A browser that refuses storage still gets the theme, just not the memory of it.
    }
  }, [mode]);

  const Icon = THEME_ICON[mode];
  return (
    <button
      className="gb-iconbtn"
      type="button"
      aria-label={`Theme: ${THEME_LABEL[mode]}. Change theme`}
      title={`Theme: ${THEME_LABEL[mode]} — click to change`}
      onClick={() => setMode(MODES[(MODES.indexOf(mode) + 1) % MODES.length]!)}
    >
      <Icon strokeWidth={1.5} aria-hidden="true" />
    </button>
  );
}

/**
 * The unread count, polled: notifications are written by a worker, not by this session. The
 * badge is mounted once by the shell, so a route change neither refetches nor restarts it.
 */
function UnreadCount() {
  const unread = useQuery({
    queryKey: ['notifications', 'badge'],
    queryFn: () => api.get<NotificationPage>('/notifications?limit=1&unread=true'),
    refetchInterval: 60_000,
    staleTime: 60_000,
  });
  const count = unread.data?.unreadCount ?? 0;
  return count > 0 ? <i aria-label={`${count} unread`}>{count}</i> : null;
}

function initials(name: string | undefined): string {
  if (!name) return '··';
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts.at(-1)?.[0] ?? '')).toUpperCase();
}
