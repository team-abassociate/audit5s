import type {
  AssignmentStatus,
  AuditStatus,
  AuditZoneStatus,
  CorrectiveActionStatus,
  KaizenStatus,
  Role,
} from '@audit5s/contracts';

/**
 * The state machines of ARCHITECTURE.md PART 7, as a **table**.
 *
 * PART 7's opening sentence is the requirement: transitions are declared as data, not as
 * scattered `if` statements, and `canTransition` is the only way a status changes anywhere
 * — API handler, sync handler, worker or Super Admin override. That is what makes "status
 * is not an arbitrary string" true in practice rather than in intent.
 *
 * Two properties fall out of the shape and are the reason for it:
 *
 *   - **An absent edge is a denial.** Adding a status to the enum does not silently make
 *     it reachable; someone has to write the row.
 *   - **The actor is part of the edge.** `IN_PROGRESS → CANCELLED` is legal for a Super
 *     Admin and illegal for the auditor holding the device, and the table says so rather
 *     than a handler remembering to check.
 *
 * Guards that need to read the database (is every Zone complete? does the device still own
 * the audit?) are *not* here — this package is pure. They are named on the edge as
 * `requires`, and the service checks them before calling; `InvalidStateTransition` carries
 * the unmet name so the failure is legible in a log rather than a bare 409.
 */

/** The entities that have a state machine. */
export type StateMachineEntity =
  | 'audit'
  | 'audit_zone'
  | 'audit_assignment'
  | 'corrective_action'
  | 'kaizen';

/**
 * A precondition the pure layer cannot evaluate. The service resolves each into a boolean
 * and hands the result in; naming them here keeps the guard list next to the edge it
 * guards rather than in whichever handler happened to implement it.
 */
/**
 * Every guard the table can name, as data.
 *
 * A `const` array rather than a bare union so the exhaustive suite can iterate it. It was
 * a union, and the list of "all guards" in the test was kept by hand beside it — which
 * held exactly until R-33 added one and the suite began asserting that a guarded edge was
 * illegal, because the guard it had never heard of was not in its list.
 */
export const TRANSITION_GUARDS = [
  /** `owning_device_id` is free, or already this device (D7). */
  'device_owns_audit',
  /** Every `audit_zone` of the audit is COMPLETED, and there is at least one. */
  'all_zones_completed',
  /** Every question of the pinned checklist version has a response (7.2). */
  'all_questions_answered',
  /** At least one non-deleted evidence row — the WALK_BY minimum (7.2). */
  'has_evidence',
  /** A selfie evidence row exists, as `EXTERNAL_5S` / `CROSS_5S` / `WALK_BY` require. */
  'selfie_captured',
  /** The actor still holds an ACTIVE membership in the audit's Unit. */
  'membership_active',
  /** A free-text reason was supplied. Cancellation and rejection both demand one. */
  'reason_given',
  /** R-33: this audit has been restarted fewer than `MAX_AUDIT_RESTARTS` times. */
  'restarts_remaining',
  /** Every step of the Kaizen Sheet marked REQUIRED is filled (`missingKaizenFields`). */
  'kaizen_sheet_complete',
] as const;

export type TransitionGuard = (typeof TRANSITION_GUARDS)[number];

export interface Transition<S extends string> {
  from: S;
  to: S;
  /** Roles that may make this move. Empty means the system makes it, never a user. */
  actors: readonly Role[];
  guards?: readonly TransitionGuard[];
  /** Why this edge exists, for the reader of the table. */
  note?: string;
}

/**
 * `audit` (7.1).
 *
 * `CANCELLED` is reachable from every pre-terminal status, by a Super Admin or by the
 * auditor's own "Abort audit" (owner, 2026-10-12), with a reason. It still only sets a
 * status: invariant A-1 says no path deletes an audit, so there is no edge to `[*]`. A
 * cancelled audit leaves every list instead.
 */
/**
 * R-33's cap. Two, and the number lives here rather than in the service because both the
 * server's refusal and the field app's "2 restarts left" have to mean the same thing.
 */
export const MAX_AUDIT_RESTARTS = 2;

/** How many restarts an audit has left. Never negative, whatever the stored count says. */
export function restartsRemaining(restartCount: number): number {
  return Math.max(0, MAX_AUDIT_RESTARTS - restartCount);
}

// R-52: a Coordinator conducts audits of their own Unit, on every edge an auditor takes.
export const AUDIT_TRANSITIONS: readonly Transition<AuditStatus>[] = [
  {
    from: 'ASSIGNED',
    to: 'READY',
    actors: ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER'],
    guards: ['selfie_captured'],
    note: 'Auditor opens the assignment; selfie and location are captured first',
  },
  {
    from: 'READY',
    to: 'IN_PROGRESS',
    actors: ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER'],
    guards: ['device_owns_audit', 'membership_active'],
    note: 'The device claims the single-writer lock (D7)',
  },
  {
    from: 'IN_PROGRESS',
    to: 'PAUSED',
    actors: ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER', 'SUPER_ADMIN'],
    note: 'Abort: save + pause + notify + resume (N7). Nothing is discarded',
  },
  {
    from: 'PAUSED',
    to: 'IN_PROGRESS',
    actors: ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER'],
    guards: ['device_owns_audit', 'membership_active'],
    note: 'Resume, from the persisted cursors',
  },
  {
    from: 'IN_PROGRESS',
    to: 'COMPLETED',
    actors: ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER'],
    guards: ['all_zones_completed'],
    note: 'Server recomputes every score on this edge (D5)',
  },
  {
    from: 'COMPLETED',
    to: 'CORRECTIVE_ACTION_OPEN',
    actors: [],
    note: 'System, on materialising the first nonconformity (Phase 6)',
  },
  {
    from: 'COMPLETED',
    to: 'CLOSED',
    actors: [],
    note: 'System, when a completed audit raised no nonconformity',
  },
  { from: 'CORRECTIVE_ACTION_OPEN', to: 'PARTIALLY_CLOSED', actors: [] },
  { from: 'CORRECTIVE_ACTION_OPEN', to: 'CLOSED', actors: [] },
  { from: 'PARTIALLY_CLOSED', to: 'CLOSED', actors: [] },
  { from: 'PARTIALLY_CLOSED', to: 'CORRECTIVE_ACTION_OPEN', actors: [] },
  {
    from: 'CLOSED',
    to: 'PARTIALLY_CLOSED',
    actors: ['SUPER_ADMIN', 'COORDINATOR'],
    note: 'A Super Admin, or the Coordinator of the Unit (R-43), reopens a corrective action after the fact',
  },
  /*
   * R-33 — the way back from an accidental *Finish audit*.
   *
   * Four `from` statuses rather than one, because "finished" is four statuses by the time
   * a person notices: an audit that raised no nonconformity is already CLOSED, and one
   * that raised some has moved on through the corrective-action rollup. Refusing the
   * restart on those would make the feature depend on whether the audit happened to have
   * findings, which is not a distinction the auditor made.
   *
   * CANCELLED is deliberately not among them: that is an administrative voiding by a
   * Super Admin (A-1), not a finish, and un-voiding it is not the auditor's to do.
   *
   * Both guards matter. `restarts_remaining` is the cap that makes this a correction
   * rather than an open door; `reason_given` is A-2's — a completed audit changes only
   * through a path that records why.
   */
  ...(['COMPLETED', 'CORRECTIVE_ACTION_OPEN', 'PARTIALLY_CLOSED', 'CLOSED'] as const).map(
    (from) => ({
      from,
      to: 'IN_PROGRESS' as const,
      actors: ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER', 'SUPER_ADMIN'] as const,
      guards: ['restarts_remaining', 'reason_given'] as const,
      note: 'Restart after finishing (R-33). Capped at two, and logged with its reason',
    }),
  ),
  ...(['ASSIGNED', 'READY', 'IN_PROGRESS', 'PAUSED'] as const).map((from) => ({
    from,
    to: 'CANCELLED' as const,
    actors: ['SUPER_ADMIN', 'CONSULTANT', 'COORDINATOR', 'ZONE_LEADER'] as const,
    guards: ['reason_given'] as const,
    note: 'Voiding, or the auditor\'s Abort audit. Every row is retained (A-1); it leaves every list',
  })),
];

/**
 * `audit_zone` (7.2).
 *
 * `COMPLETED → IN_PROGRESS` exists for the Super Admin reopen, and only while the parent
 * audit is not itself COMPLETED — that condition is A-2's, enforced by the trigger in
 * migration 0006 and by the service, not expressible as an edge here.
 */
export const AUDIT_ZONE_TRANSITIONS: readonly Transition<AuditZoneStatus>[] = [
  {
    from: 'DRAFT',
    to: 'IN_PROGRESS',
    actors: ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER'],
    guards: ['device_owns_audit'],
    note: 'First response saved, or first photo captured on a walk-by',
  },
  {
    from: 'IN_PROGRESS',
    to: 'COMPLETED',
    actors: ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER'],
    guards: ['all_questions_answered'],
    note: 'Finish a scored Zone (EXTERNAL_5S, CROSS_5S). Section scores are written here',
  },
  {
    // §7.2's guard table gives this move two forms, by audit type: a scored Zone needs
    // every question answered, a walk-by needs "≥1 non-deleted evidence row" — the
    // "minimum one live photo per Zone" rule, which is the *whole* of a walk-by's
    // completion requirement because it has no questionnaire to answer (§2.7).
    //
    // Two edges rather than one edge with two guards, because the guards are alternatives
    // and not a conjunction: requiring both would make a walk-by uncompletable and a
    // scored Zone need a photograph it was never asked for. The service supplies whichever
    // guard the audit type makes applicable, so exactly one of these can ever be met.
    from: 'IN_PROGRESS',
    to: 'COMPLETED',
    actors: ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER'],
    guards: ['has_evidence'],
    note: 'Finish a WALK_BY Zone: at least one photograph (§7.2)',
  },
  {
    from: 'COMPLETED',
    to: 'IN_PROGRESS',
    actors: ['SUPER_ADMIN'],
    guards: ['reason_given'],
    note: 'Reopen; logged as audit.changed_after_completion (A-2)',
  },
  /*
   * The auditor's "abort this Zone". Only from an unfinished Zone: a finished one has a
   * score somebody may already have read, and taking it back is A-2's override, not this.
   * Terminal — the Zone may be audited again, but as a new audit Zone.
   */
  ...(['DRAFT', 'IN_PROGRESS'] as const).map((from) => ({
    from,
    to: 'WITHDRAWN' as const,
    actors: ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER'] as const,
    note: 'Abort this Zone: out of the score and the finish guard, lock released, rows kept',
  })),
];

/** `audit_assignment`. AA-1: revoking the membership cancels rather than deletes. */
export const ASSIGNMENT_TRANSITIONS: readonly Transition<AssignmentStatus>[] = [
  { from: 'ASSIGNED', to: 'ACCEPTED', actors: ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER'] },
  { from: 'ASSIGNED', to: 'IN_PROGRESS', actors: ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER'] },
  { from: 'ACCEPTED', to: 'IN_PROGRESS', actors: ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER'] },
  { from: 'IN_PROGRESS', to: 'COMPLETED', actors: ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER'] },
  {
    from: 'ASSIGNED',
    to: 'CANCELLED',
    actors: ['SUPER_ADMIN'],
    note: 'Also the system path when a membership is revoked (AA-1)',
  },
  { from: 'ACCEPTED', to: 'CANCELLED', actors: ['SUPER_ADMIN'] },
  { from: 'IN_PROGRESS', to: 'CANCELLED', actors: ['SUPER_ADMIN'] },
  { from: 'ASSIGNED', to: 'EXPIRED', actors: [], note: 'System, when due_at passes unstarted' },
  { from: 'ACCEPTED', to: 'EXPIRED', actors: [] },
];

/** `corrective_action` (7.3). Defined here in full; Phase 6 wires the endpoints to it. */
export const CORRECTIVE_ACTION_TRANSITIONS: readonly Transition<CorrectiveActionStatus>[] = [
  // R-23: an answer with an after-photo closes the item directly. The two edges into
  // ACTION_SUBMITTED stay so rows submitted before the change can still be reviewed.
  // Owner, 2026-10-13: a Coordinator answers their own Unit's actions as a Zone Leader does.
  // R-78: a Consultant answers a leaderless Zone's (scope decides which).
  { from: 'OPEN', to: 'VERIFIED', actors: ['ZONE_LEADER', 'COORDINATOR', 'CONSULTANT'] },
  { from: 'REOPENED', to: 'VERIFIED', actors: ['ZONE_LEADER', 'COORDINATOR', 'CONSULTANT'] },
  { from: 'OPEN', to: 'ACTION_SUBMITTED', actors: ['ZONE_LEADER'] },
  { from: 'OPEN', to: 'NOT_POSSIBLE', actors: ['ZONE_LEADER', 'COORDINATOR', 'CONSULTANT'], guards: ['reason_given'] },
  // R-43: a Coordinator reviews their own Unit's actions as a Super Admin does — accepting
  // or reopening a "not possible", and disapproving a closure (`VERIFIED → REOPENED`).
  // Approving a closure moves no status, so it has no edge here.
  { from: 'ACTION_SUBMITTED', to: 'VERIFIED', actors: ['SUPER_ADMIN', 'COORDINATOR'] },
  { from: 'ACTION_SUBMITTED', to: 'REOPENED', actors: ['SUPER_ADMIN', 'COORDINATOR'], guards: ['reason_given'] },
  { from: 'NOT_POSSIBLE', to: 'VERIFIED', actors: ['SUPER_ADMIN', 'COORDINATOR'] },
  { from: 'NOT_POSSIBLE', to: 'REOPENED', actors: ['SUPER_ADMIN', 'COORDINATOR'], guards: ['reason_given'] },
  { from: 'REOPENED', to: 'ACTION_SUBMITTED', actors: ['ZONE_LEADER'] },
  { from: 'REOPENED', to: 'NOT_POSSIBLE', actors: ['ZONE_LEADER', 'COORDINATOR', 'CONSULTANT'], guards: ['reason_given'] },
  { from: 'VERIFIED', to: 'REOPENED', actors: ['SUPER_ADMIN', 'COORDINATOR'], guards: ['reason_given'] },

  /**
   * R-31: the finding was withdrawn because the mark it rested on was corrected.
   *
   * No actors, which in this table means the **system** takes it: nobody acts on the
   * corrective action itself. Somebody corrected an answer three tables away, through A-2's
   * logged override, and this is the consequence. Giving it a human actor would invite a
   * "withdraw" button, and a finding you may dismiss without correcting the mark behind it
   * is a finding you may dismiss.
   *
   * `reason_given` all the same: the override's justification is the reason, and the edge
   * says so rather than letting a caller take it with nothing recorded.
   *
   * There is no `VERIFIED → WITHDRAWN`. Somebody went and fixed that one and somebody
   * verified it; the mark being wrong afterwards does not unmake the work, and erasing it
   * would be the one outcome nobody involved would recognise.
   */
  { from: 'OPEN', to: 'WITHDRAWN', actors: [], guards: ['reason_given'] },
  { from: 'REOPENED', to: 'WITHDRAWN', actors: [], guards: ['reason_given'] },
  { from: 'ACTION_SUBMITTED', to: 'WITHDRAWN', actors: [], guards: ['reason_given'] },
  { from: 'NOT_POSSIBLE', to: 'WITHDRAWN', actors: [], guards: ['reason_given'] },
  /*
   * A withdrawn finding that comes back (R-33).
   *
   * Withdrawal says "there was nothing to fix"; if the photograph is a live nonconformity
   * again — because the audit was restarted and the mark went back to a 0 — then there is
   * something to fix after all, and the same row says so rather than a second one. The
   * unique index on `evidence_id` makes that not merely tidier but the only option: one
   * photograph has one action, for its whole life.
   *
   * REOPENED rather than OPEN, because that is what this is: a finding somebody has
   * already seen come and go. It carries a fresh due date, like every other reopening.
   *
   * The system's edge, with no actor, for the reason every other withdrawal edge has none:
   * nobody pressed anything. The auditor changed a mark and this followed.
   */
  { from: 'WITHDRAWN', to: 'REOPENED', actors: [], guards: ['reason_given'] },
];

/**
 * `kaizen` (R-48, plans/kaizen-module.md §4.2). Migration 0044's trigger holds the same
 * edges in SQL; this is the one the API and both clients ask.
 *
 * The author is not a role, so "only the author submits" is the service's scope check
 * (`kaizen:create` under `own_record`), not an edge. REJECTED has no way out; APPROVED only
 * the author's reopen (R-94), which sends it round review again.
 */
export const KAIZEN_TRANSITIONS: readonly Transition<KaizenStatus>[] = [
  // R-88: a Coordinator records one too. The service approves theirs on submit: no one reviews it.
  // R-95: a Consultant granted Kaizen files one too, in a Unit they are assigned to.
  { from: 'DRAFT', to: 'SUBMITTED', actors: ['ZONE_LEADER', 'COORDINATOR', 'CONSULTANT'], guards: ['kaizen_sheet_complete'] },
  {
    from: 'SENT_BACK',
    to: 'SUBMITTED',
    actors: ['ZONE_LEADER', 'COORDINATOR', 'CONSULTANT'],
    guards: ['kaizen_sheet_complete'],
    note: 'Edit & resubmit',
  },
  { from: 'SUBMITTED', to: 'APPROVED', actors: ['COORDINATOR'] },
  { from: 'SUBMITTED', to: 'SENT_BACK', actors: ['COORDINATOR'], guards: ['reason_given'] },
  { from: 'SUBMITTED', to: 'REJECTED', actors: ['COORDINATOR'], guards: ['reason_given'] },
  // R-94: the author takes it back to fix it, awaiting review or approved, at most
  // KAIZEN_MAX_REOPENS times in all. A Coordinator's own is approved on submit, so only an
  // approved one is theirs to reopen; resubmitted, it is approved again.
  { from: 'SUBMITTED', to: 'DRAFT', actors: ['ZONE_LEADER', 'CONSULTANT'], note: 'Author reopens to edit' },
  { from: 'APPROVED', to: 'DRAFT', actors: ['ZONE_LEADER', 'COORDINATOR', 'CONSULTANT'], note: 'Author reopens to edit; reviewed again' },
];

const TABLES = {
  audit: AUDIT_TRANSITIONS,
  audit_zone: AUDIT_ZONE_TRANSITIONS,
  audit_assignment: ASSIGNMENT_TRANSITIONS,
  corrective_action: CORRECTIVE_ACTION_TRANSITIONS,
  kaizen: KAIZEN_TRANSITIONS,
} as const satisfies Record<StateMachineEntity, readonly Transition<string>[]>;

/** What the caller knows that the table cannot: who is asking, and which guards hold. */
export interface TransitionContext {
  /**
   * `null` means the system is making the move — the audit rolling to
   * `CORRECTIVE_ACTION_OPEN`, an assignment expiring. Edges with an empty `actors` list are
   * exactly the system's, and a user may not take them however privileged.
   */
  role: Role | null;
  /** Guards the caller has already established. Anything unlisted is treated as unmet. */
  satisfied?: readonly TransitionGuard[];
}

export type TransitionRefusal =
  | { reason: 'NO_SUCH_EDGE' }
  | { reason: 'ROLE_NOT_PERMITTED'; allowedRoles: readonly Role[] }
  | { reason: 'GUARD_UNMET'; guard: TransitionGuard };

export type TransitionVerdict = { allowed: true } | ({ allowed: false } & TransitionRefusal);

/**
 * The one function every status change goes through.
 *
 * A same-status move (`COMPLETED → COMPLETED`) is **not** an edge and is refused here. The
 * endpoints that are idempotent — `complete`, `pause`, `start` — detect that case before
 * asking, and return the existing resource; letting it through the table instead would make
 * "already there" indistinguishable from "legally moved", which is precisely what the
 * audit-logged override path needs to tell apart.
 */
/**
 * Whether `role` may take `edge`. `null` is the system, which alone takes an edge with no
 * actors. R-18: a Super Admin takes any move a person may take.
 */
function admits(edge: Transition<string>, role: Role | null): boolean {
  if (role === null) return edge.actors.length === 0;
  if (edge.actors.length === 0) return false;
  return role === 'SUPER_ADMIN' || (edge.actors as readonly Role[]).includes(role);
}

export function canTransition(
  entity: StateMachineEntity,
  from: string,
  to: string,
  context: TransitionContext,
): TransitionVerdict {
  const edges = TABLES[entity].filter((edge) => edge.from === from && edge.to === to);
  if (edges.length === 0) {
    return { allowed: false, reason: 'NO_SUCH_EDGE' };
  }

  // A status pair may appear more than once only if a future table needs role-specific
  // guards on the same move; taking the first that admits the actor keeps that open.
  const permitted = edges.filter((edge) => admits(edge, context.role));

  if (permitted.length === 0) {
    const actors = [...new Set(edges.flatMap((edge) => edge.actors))];
    return { allowed: false, reason: 'ROLE_NOT_PERMITTED', allowedRoles: actors };
  }

  const satisfied = new Set(context.satisfied ?? []);
  let firstUnmet: TransitionGuard | null = null;

  for (const edge of permitted) {
    const unmet = (edge.guards ?? []).find((guard) => !satisfied.has(guard));
    if (!unmet) {
      return { allowed: true };
    }
    // The **first** edge's unmet guard, not the last. Where a move has alternative forms —
    // `audit_zone IN_PROGRESS → COMPLETED` has one for a scored Zone and one for a walk-by
    // — the refusal should name the guard of the canonical form, which is the one declared
    // first. Reporting whichever edge happened to be examined last makes the message
    // depend on table order rather than on what the caller was actually trying to do.
    firstUnmet ??= unmet;
  }

  return { allowed: false, reason: 'GUARD_UNMET', guard: firstUnmet! };
}

/**
 * Raised on an illegal transition. It carries the entity, both statuses and the refusal, so
 * the log line and the RFC 7807 detail both say *which* rule refused rather than "conflict".
 */
export class InvalidStateTransition extends Error {
  constructor(
    readonly entity: StateMachineEntity,
    readonly from: string,
    readonly to: string,
    readonly refusal: TransitionRefusal,
  ) {
    super(describeRefusal(entity, from, to, refusal));
    this.name = 'InvalidStateTransition';
  }
}

/** `canTransition`, but it raises. The service layer uses this; guards use the verdict. */
export function assertTransition(
  entity: StateMachineEntity,
  from: string,
  to: string,
  context: TransitionContext,
): void {
  const verdict = canTransition(entity, from, to, context);
  if (!verdict.allowed) {
    const { allowed: _allowed, ...refusal } = verdict;
    throw new InvalidStateTransition(entity, from, to, refusal as TransitionRefusal);
  }
}

function describeRefusal(
  entity: StateMachineEntity,
  from: string,
  to: string,
  refusal: TransitionRefusal,
): string {
  const move = `${entity} ${from} → ${to}`;
  switch (refusal.reason) {
    case 'NO_SUCH_EDGE':
      return `${move} is not a transition this state machine defines`;
    case 'ROLE_NOT_PERMITTED':
      return `${move} is not permitted for this role (allowed: ${
        refusal.allowedRoles.length > 0 ? refusal.allowedRoles.join(', ') : 'the system only'
      })`;
    case 'GUARD_UNMET':
      return `${move} is blocked: ${refusal.guard}`;
  }
}

/**
 * Every status reachable from `from` for this actor, ignoring guards. Drives UI affordances.
 *
 * De-duplicated, because a move may have more than one form: `audit_zone IN_PROGRESS →
 * COMPLETED` is declared twice, once for a scored Zone and once for a walk-by. They are
 * alternative routes to one destination, and a screen that rendered "Finish Zone" twice
 * would be showing the table's shape rather than the auditor's choices.
 */
export function nextStatuses(
  entity: StateMachineEntity,
  from: string,
  role: Role | null,
): string[] {
  const reachable = TABLES[entity]
    .filter(
      (edge) =>
        edge.from === from && admits(edge, role),
    )
    .map((edge) => edge.to);

  return [...new Set(reachable)];
}

/** The whole table for one entity, for tests and for the admin console's status legend. */
export function transitionsFor(entity: StateMachineEntity): readonly Transition<string>[] {
  return TABLES[entity];
}
