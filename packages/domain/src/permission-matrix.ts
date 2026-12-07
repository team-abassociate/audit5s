import type { Resource, Role, ScopeResolverName, PermissionKey } from '@audit5s/contracts';
import type { ActorContext } from './scope';

/**
 * The authorization matrix of ARCHITECTURE.md §6.3, as data.
 *
 * This is the single definition. `apps/api`'s seed writes `permission` and `role_permission`
 * from it, `PermissionGuard` reads it, and the authorization-matrix test suite asserts that
 * the seeded rows and this table agree — so the document, the seed and the runtime cannot
 * drift (§12.4).
 *
 * Two rules that this shape encodes deliberately:
 *
 *   - **Role alone never authorizes anything.** A grant is a role *plus* a scope resolver;
 *     there is no way to express "this role may do this" without naming the scope.
 *   - **`SUPER_ADMIN` is not a bypass flag** (AZ-4). It appears as the `organization`
 *     resolver, which resolves to the predicate `TRUE` through the same code path as every
 *     other resolver, so every query is still built the same way.
 *
 * An action absent from a role's grants is denied. `Audit.delete` appears nowhere, for
 * anyone, by design (D8).
 */

export interface ScopeGrant {
  resolver: ScopeResolverName;
  /**
   * An additional constraint the matrix cell states in prose, enforced in the service
   * layer. Present so the constraint is visible next to the grant rather than only in the
   * handler that implements it.
   */
  condition?: string;
}

export interface PermissionDefinition {
  resource: Resource;
  action: string;
  description: string;
  grants: Partial<Record<Role, ScopeGrant>>;
}

const org: ScopeGrant = { resolver: 'organization' };
const ownUnit: ScopeGrant = { resolver: 'own_unit' };
const ownRecord: ScopeGrant = { resolver: 'own_record' };
const assignedUnits: ScopeGrant = { resolver: 'assigned_units' };
const ownAudits: ScopeGrant = { resolver: 'own_audits' };

/** Every role, for the read-only reference data that all four may see. */
const allRoles = (grant: ScopeGrant): Partial<Record<Role, ScopeGrant>> => ({
  SUPER_ADMIN: grant,
  CONSULTANT: grant,
  COORDINATOR: grant,
  ZONE_LEADER: grant,
});

const DEFINITIONS: readonly PermissionDefinition[] = [
  // ---------------------------------------------------------------- Identity & access
  {
    resource: 'user',
    action: 'create',
    description: 'Create a user account and allocate its login ID',
    grants: {
      SUPER_ADMIN: org,
      COORDINATOR: { resolver: 'own_unit', condition: 'target role must be ZONE_LEADER' },
    },
  },
  {
    resource: 'user',
    action: 'read',
    description: 'Read user records',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: ownRecord,
      // R-64: never the Unit's Consultants, nor another Coordinator.
      COORDINATOR: { resolver: 'own_unit', condition: 'Zone Leaders of the Unit, and themselves' },
      ZONE_LEADER: ownRecord,
    },
  },
  {
    resource: 'user',
    action: 'update',
    description: 'Update a user record',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: { resolver: 'own_record', condition: 'profile fields only' },
      COORDINATOR: { resolver: 'own_unit', condition: 'target role must be ZONE_LEADER' },
      ZONE_LEADER: { resolver: 'own_record', condition: 'profile fields only' },
    },
  },
  {
    resource: 'user',
    action: 'disable',
    description: 'Disable a user, revoking sessions and devices',
    grants: {
      SUPER_ADMIN: org,
      COORDINATOR: { resolver: 'own_unit', condition: 'target role must be ZONE_LEADER' },
    },
  },
  {
    /**
     * "Remove from the system", as far as D8 allows: the account is archived, not deleted.
     * Nothing is ever hard-deleted here — every audit, photograph and log entry names the
     * person who made it — so an archived user leaves every list and every picker while the
     * record of what they did stays exactly as it was (R-25).
     */
    resource: 'user',
    action: 'archive',
    description: 'Archive a user: removed from every list, history untouched',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'user',
    action: 'reset_password',
    description: 'Issue a fresh bootstrap credential and force a reset',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: ownRecord,
      COORDINATOR: { resolver: 'own_unit', condition: 'target role must be ZONE_LEADER' },
      ZONE_LEADER: ownRecord,
    },
  },
  {
    resource: 'role_permission',
    action: 'read',
    description: 'Read the role/permission matrix',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'role_permission',
    action: 'update',
    description: 'Change the role/permission matrix',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'device',
    action: 'list',
    description: 'List registered devices',
    grants: { SUPER_ADMIN: org, CONSULTANT: ownRecord, COORDINATOR: ownRecord, ZONE_LEADER: ownRecord },
  },
  {
    resource: 'device',
    action: 'revoke',
    description: 'Revoke a device',
    grants: { SUPER_ADMIN: org, CONSULTANT: ownRecord, COORDINATOR: ownRecord, ZONE_LEADER: ownRecord },
  },

  // ------------------------------------------------------------- Units & memberships
  {
    resource: 'unit',
    action: 'create',
    description: 'Create a Unit',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'unit',
    action: 'read',
    description: 'Read Unit master data',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: assignedUnits,
      COORDINATOR: ownUnit,
      ZONE_LEADER: ownUnit,
    },
  },
  {
    // Invariant U-1. Deliberately a separate permission from `update_profile` so that the
    // Coordinator's denial is a missing grant, not a runtime field check alone.
    resource: 'unit',
    action: 'update_identity',
    description: 'Change Unit name or code (U-1)',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'unit',
    action: 'update_profile',
    description: 'Change Unit address, contact, geofence or timezone',
    grants: { SUPER_ADMIN: org, COORDINATOR: ownUnit },
  },
  {
    // §2.6: a cross audit needs no assignment; this only tells the Zone Leaders to run one.
    resource: 'unit',
    action: 'call_cross_audit',
    description: "Notify the Unit's Zone Leaders to cross-audit it",
    grants: { COORDINATOR: ownUnit },
  },
  {
    resource: 'unit',
    action: 'archive',
    description: 'Archive a Unit',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'unit_membership',
    action: 'create',
    description: 'Assign a user to a Unit',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'unit_membership',
    action: 'revoke',
    description: 'Revoke a Unit assignment',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'unit_membership',
    action: 'read',
    description: 'Read Unit assignments',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: ownRecord,
      COORDINATOR: { resolver: 'own_unit', condition: 'Zone Leaders of the Unit, and themselves (R-64)' },
      ZONE_LEADER: ownUnit,
    },
  },

  // ------------------------------------------------------------------------- Zones
  {
    resource: 'zone',
    action: 'create',
    description: 'Create a Zone',
    grants: { SUPER_ADMIN: org, COORDINATOR: ownUnit },
  },
  {
    resource: 'zone',
    action: 'read',
    description: 'Read Zones',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: assignedUnits,
      COORDINATOR: ownUnit,
      ZONE_LEADER: ownUnit,
    },
  },
  {
    resource: 'zone',
    action: 'update',
    description: 'Update a Zone',
    grants: { SUPER_ADMIN: org, COORDINATOR: ownUnit },
  },
  {
    resource: 'zone',
    action: 'archive',
    description: 'Archive a Zone',
    grants: { SUPER_ADMIN: org, COORDINATOR: ownUnit },
  },
  {
    resource: 'zone',
    action: 'assign_leader',
    description: 'Point a Zone at its Zone Leader (a responsibility pointer, not a grant)',
    grants: { SUPER_ADMIN: org, COORDINATOR: ownUnit },
  },

  // --------------------------------------------------------------------- Industries
  // The same shape as the checklist catalogue below, and for the same reason: an industry
  // is organization-wide reference data (D2) carrying no Unit-identifying information, and
  // every client needs the label on a catalogue it is already allowed to read. Writing is
  // a Super Admin's — deciding what sector a business is in is not day-to-day upkeep.
  {
    resource: 'industry',
    action: 'create',
    description: 'Add an industry',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'industry',
    action: 'update',
    description: 'Rename or reorder an industry',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'industry',
    action: 'archive',
    description: 'Archive an industry',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'industry',
    action: 'read',
    description: 'Read the list of industries',
    grants: allRoles(org),
  },

  // --------------------------------------------------------------------- Checklists
  // Organization-wide reference data (D2): read access is intentionally broad, because it
  // carries no Unit-identifying information and every field client must cache it offline.
  {
    resource: 'checklist_template',
    action: 'create',
    description: 'Create a checklist template',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'checklist_template',
    action: 'update',
    description: 'Update a checklist template',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'checklist_template',
    action: 'archive',
    description: 'Archive a checklist template',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'checklist_template',
    action: 'read',
    description: 'Read the checklist catalogue',
    grants: allRoles(org),
  },
  {
    resource: 'checklist_version',
    action: 'read',
    description: 'Read a published checklist version and its questions',
    grants: allRoles(org),
  },
  {
    resource: 'checklist_version',
    action: 'publish',
    description: 'Publish a draft checklist version',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'checklist_version',
    action: 'deactivate',
    description: 'Archive a published checklist version',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'checklist_import',
    action: 'upload',
    description: 'Upload a checklist workbook',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'checklist_import',
    action: 'preview',
    description: 'Validate and preview an import job',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'checklist_import',
    action: 'commit',
    description: 'Commit an import job into a draft version',
    grants: { SUPER_ADMIN: org },
  },

  // --------------------------------------------------------- Assignments and audits
  {
    resource: 'audit_assignment',
    action: 'create',
    description: 'Assign an audit to a Consultant',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'audit_assignment',
    action: 'read',
    description: 'Read audit assignments',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: { resolver: 'own_record', condition: 'assignee only' },
      COORDINATOR: ownUnit,
      ZONE_LEADER: ownUnit,
    },
  },
  {
    resource: 'audit_assignment',
    action: 'cancel',
    description: 'Cancel an audit assignment',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'audit',
    action: 'create_external',
    description: 'Start an EXTERNAL_5S audit',
    grants: {
      // R-20: access to the Unit is enough; an open assignment is linked when one exists.
      CONSULTANT: { resolver: 'assigned_units' },
      // R-52: a Coordinator audits their own Unit as a Super Admin audits any.
      COORDINATOR: ownUnit,
    },
  },
  {
    resource: 'audit',
    action: 'create_walk_by',
    description: 'Start a WALK_BY audit',
    grants: { CONSULTANT: assignedUnits, COORDINATOR: ownUnit },
  },
  {
    resource: 'audit',
    action: 'create_cross',
    description: 'Start a CROSS_5S audit',
    grants: {
      // N4 + D9: any active Zone of the Unit, including one the leader owns. Not a bug.
      COORDINATOR: ownUnit,
      ZONE_LEADER: { resolver: 'own_unit', condition: 'any active Zone; self-audit permitted (D9)' },
    },
  },
  {
    resource: 'audit',
    action: 'read',
    description: 'Read audits',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: ownAudits,
      COORDINATOR: ownUnit,
      ZONE_LEADER: ownUnit,
    },
  },
  {
    resource: 'audit',
    action: 'update',
    description: 'Update an in-progress audit',
    grants: {
      CONSULTANT: { resolver: 'own_audits', condition: 'owning_device_id must match the caller' },
      COORDINATOR: { resolver: 'own_audits', condition: 'owning_device_id must match the caller' },
      ZONE_LEADER: { resolver: 'own_audits', condition: 'owning_device_id must match the caller' },
    },
  },
  {
    resource: 'audit',
    action: 'pause',
    description: 'Pause (abort) an audit',
    grants: { SUPER_ADMIN: org, CONSULTANT: ownAudits, COORDINATOR: ownAudits, ZONE_LEADER: ownAudits },
  },
  {
    resource: 'audit',
    action: 'resume',
    description: 'Resume a paused audit',
    grants: { CONSULTANT: ownAudits, COORDINATOR: ownAudits, ZONE_LEADER: ownAudits },
  },
  {
    resource: 'audit',
    action: 'complete',
    description: 'Complete an audit',
    grants: { CONSULTANT: ownAudits, COORDINATOR: ownAudits, ZONE_LEADER: ownAudits },
  },
  {
    resource: 'audit',
    action: 'cancel',
    // The auditor's "Abort audit" (owner, 2026-10-12): an unfinished audit of their own.
    description: 'Cancel an audit',
    grants: { SUPER_ADMIN: org, CONSULTANT: ownAudits, COORDINATOR: ownAudits, ZONE_LEADER: ownAudits },
  },
  {
    /*
     * R-33. The same shape as `edit_after_completion`, because it is the same door: a
     * change to a finished audit, justified and logged. The auditor holds a key to their
     * own audits and no others — a Consultant handed a colleague's finished audit gets a
     * 404, like any other out-of-scope read (AZ-3).
     */
    resource: 'audit',
    action: 'restart',
    description: 'Restart a finished audit; capped at two and always written to the log',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: {
        resolver: 'own_audits',
        condition: 'the actor conducted this audit; two restarts, justification logged (R-33)',
      },
      COORDINATOR: {
        resolver: 'own_audits',
        condition: 'the actor conducted this audit; two restarts, justification logged (R-33)',
      },
      ZONE_LEADER: {
        resolver: 'own_audits',
        condition: 'the actor conducted this audit; two restarts, justification logged (R-33)',
      },
    },
  },
  {
    /**
     * A-2's only door, and since R-30 it has two keys.
     *
     * The Super Admin may correct any audit. A Consultant may correct **their own**, which
     * is what `own_audits` says and the reason this is not simply widened to a role: an
     * auditor revising the marks they recorded is the case the product owner asked for; an
     * auditor revising a colleague's completed audit is not, and the resolver is what keeps
     * those apart.
     *
     * A-2 itself is unchanged. This is still the only path, it still requires a
     * justification, and it still writes an `audit.changed_after_completion` entry with the
     * before and the after. What R-30 settled is who may walk through it, not whether the
     * door records who did.
     */
    resource: 'audit',
    action: 'edit_after_completion',
    description: 'Override a completed audit; always written to the audit log',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: {
        resolver: 'own_audits',
        condition: 'the actor conducted this audit; justification required and logged (R-30)',
      },
      COORDINATOR: {
        resolver: 'own_audits',
        condition: 'the actor conducted this audit; justification required and logged (R-30)',
      },
      // R-61: a Zone Leader corrects their own audits the same way.
      ZONE_LEADER: {
        resolver: 'own_audits',
        condition: 'the actor conducted this audit; justification required and logged (R-61)',
      },
    },
  },
  {
    // §9.5 Layer 1's force-release. A Super Admin only: breaking another device's
    // single-writer lock is an administrative act, and the endpoint audit-logs it.
    resource: 'audit',
    action: 'release_device',
    description: 'Force-release the device lock on an audit (D7)',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'audit_zone',
    action: 'create',
    description: 'Add a Zone to an audit, snapshotting its identity',
    grants: {
      CONSULTANT: { resolver: 'own_audits', condition: 'device owner' },
      COORDINATOR: { resolver: 'own_audits', condition: 'device owner' },
      ZONE_LEADER: { resolver: 'own_audits', condition: 'device owner' },
    },
  },
  {
    resource: 'audit_zone',
    action: 'update',
    description: 'Update an audit Zone',
    grants: {
      CONSULTANT: { resolver: 'own_audits', condition: 'device owner' },
      COORDINATOR: { resolver: 'own_audits', condition: 'device owner' },
      ZONE_LEADER: { resolver: 'own_audits', condition: 'device owner' },
    },
  },
  {
    resource: 'audit_zone',
    action: 'complete',
    description: 'Complete an audit Zone',
    grants: {
      CONSULTANT: { resolver: 'own_audits', condition: 'device owner' },
      COORDINATOR: { resolver: 'own_audits', condition: 'device owner' },
      ZONE_LEADER: { resolver: 'own_audits', condition: 'device owner' },
    },
  },
  {
    resource: 'audit_zone',
    action: 'read',
    description: 'Read audit Zones',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: ownAudits,
      COORDINATOR: ownUnit,
      ZONE_LEADER: ownUnit,
    },
  },
  {
    resource: 'question_response',
    action: 'upsert',
    description: 'Record an answer',
    grants: {
      CONSULTANT: {
        resolver: 'own_audits',
        condition: 'device owner; audit must not be COMPLETED',
      },
      COORDINATOR: {
        resolver: 'own_audits',
        condition: 'device owner; audit must not be COMPLETED',
      },
      ZONE_LEADER: {
        resolver: 'own_audits',
        condition: 'device owner; audit must not be COMPLETED',
      },
    },
  },
  {
    resource: 'question_response',
    action: 'read',
    description: 'Read answers',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: ownAudits,
      COORDINATOR: ownUnit,
      ZONE_LEADER: ownUnit,
    },
  },

  // ----------------------------------------------------------------------- Evidence
  {
    resource: 'evidence',
    action: 'create',
    description: 'Create an upload intent',
    grants: {
      CONSULTANT: { resolver: 'own_audits', condition: 'or assigned_actions, for CORRECTIVE_AFTER evidence (R-78)' },
      COORDINATOR: {
        resolver: 'own_audits',
        condition: 'or own_unit actions, for CORRECTIVE_AFTER evidence',
      },
      ZONE_LEADER: {
        resolver: 'own_audits',
        condition: 'or assigned_actions, for CORRECTIVE_AFTER evidence',
      },
    },
  },
  {
    resource: 'evidence',
    action: 'read',
    description: 'Read evidence metadata',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: ownAudits,
      COORDINATOR: ownUnit,
      ZONE_LEADER: ownUnit,
    },
  },
  {
    resource: 'evidence',
    action: 'view_url',
    description: 'Mint a short-TTL presigned GET for an evidence object',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: ownAudits,
      COORDINATOR: ownUnit,
      ZONE_LEADER: { resolver: 'own_unit', condition: 'or signed_token for the linked item' },
    },
  },
  {
    resource: 'evidence',
    action: 'soft_delete',
    description: 'Remove evidence before completion (E-4)',
    grants: {
      CONSULTANT: { resolver: 'own_audits', condition: 'audit must not be COMPLETED' },
      COORDINATOR: { resolver: 'own_audits', condition: 'audit must not be COMPLETED' },
      ZONE_LEADER: { resolver: 'own_audits', condition: 'audit must not be COMPLETED' },
    },
  },
  {
    resource: 'evidence',
    action: 'set_summary_flag',
    description: 'Flag a photo for the report summary',
    grants: { CONSULTANT: ownAudits, COORDINATOR: ownAudits, ZONE_LEADER: ownAudits },
  },
  {
    // DECISIONS.md R-5. Erasure is redaction, never deletion: the object is overwritten,
    // the row and its checksum survive, and the record says a photo was present.
    resource: 'evidence',
    action: 'redact',
    description: 'Redact an evidence photo, overwriting the object and keeping the record',
    grants: { SUPER_ADMIN: org },
  },

  // -------------------------------------------------------------- Corrective actions
  {
    resource: 'corrective_action',
    action: 'read',
    description: 'Read corrective actions',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: { resolver: 'own_audits', condition: 'items raised by their audit' },
      COORDINATOR: ownUnit,
      // R-78: a Zone Leader sees only their own Zone's, and those of a Zone with no leader.
      ZONE_LEADER: { resolver: 'assigned_actions', condition: "their Zone's, or a leaderless Zone's" },
    },
  },
  {
    resource: 'corrective_action',
    action: 'submit',
    description: 'Submit option A (completed) or B (not possible)',
    grants: {
      // R-78: the Zone's own leader closes it; a Zone with no leader account, any Zone
      // Leader or Consultant of the Unit. Withdraws R-3b's widening; the PDF link still answers.
      ZONE_LEADER: { resolver: 'assigned_actions', condition: "their Zone's, or a leaderless Zone's" },
      CONSULTANT: { resolver: 'assigned_actions', condition: "a leaderless Zone's, in their Units" },
      // Owner, 2026-10-13: a Coordinator records a fix in their own Unit as a Zone Leader does.
      COORDINATOR: ownUnit,
    },
  },
  {
    resource: 'corrective_action',
    action: 'verify',
    description: 'Verify a submitted corrective action, or approve a closure',
    // R-43: a Coordinator reviews their own Unit's — accepts a "not possible", approves a
    // Zone Leader's closure. Approval is never required for a closure to count.
    grants: { SUPER_ADMIN: org, COORDINATOR: ownUnit },
  },
  {
    resource: 'corrective_action',
    action: 'reopen',
    description: 'Reopen a corrective action, or disapprove a closure',
    grants: { SUPER_ADMIN: org, COORDINATOR: ownUnit },
  },
  {
    resource: 'corrective_action',
    action: 'reassign',
    description: 'Reassign a corrective action to another Zone Leader',
    grants: { SUPER_ADMIN: org, COORDINATOR: ownUnit },
  },
  {
    // CA9, R-47: one more public link to an open action, for when the PDF's is lost. A
    // Coordinator makes them for their own Unit; the PDF and the report's link list stay
    // the Super Admin's (R-39), so this is not `report_access_token:mint`.
    resource: 'corrective_action',
    action: 'link',
    description: 'Make one more Zone Leader link to a corrective action',
    grants: { SUPER_ADMIN: org, COORDINATOR: ownUnit },
  },
  {
    resource: 'corrective_action_submission',
    action: 'read',
    description: 'Read corrective-action submissions',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: ownAudits,
      COORDINATOR: ownUnit,
      ZONE_LEADER: ownUnit,
    },
  },

  // ---------------------------------------------------------------------- Reporting
  {
    // N5/N6: the official PDF is a Super Admin deliverable. A Consultant posting here gets
    // 403 because the permission is absent for the role entirely, not because of scope.
    resource: 'report',
    action: 'generate',
    description: 'Generate an official PDF report',
    grants: { SUPER_ADMIN: org },
  },
  {
    // R-39: a Coordinator reads no report. The findings, scores and answers stay theirs to
    // read; the PDF is a Super Admin deliverable handed to whoever answers it.
    resource: 'report',
    action: 'read_snapshot',
    description: 'Read report snapshot metadata',
    grants: { SUPER_ADMIN: org, ZONE_LEADER: ownUnit },
  },
  {
    resource: 'report',
    action: 'download',
    description: 'Download a report PDF',
    grants: { SUPER_ADMIN: org, ZONE_LEADER: ownUnit },
  },
  {
    resource: 'report',
    action: 'score_summary',
    description: 'Read a non-official score summary',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: ownAudits,
      COORDINATOR: ownUnit,
      ZONE_LEADER: ownUnit,
    },
  },
  {
    resource: 'report_access_token',
    action: 'mint',
    description: 'Mint a signed report/corrective-action link',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'report_access_token',
    action: 'revoke',
    description: 'Revoke a signed link',
    grants: { SUPER_ADMIN: org },
  },

  // --------------------------------------- Analytics, notifications, logs, sync
  {
    resource: 'analytics',
    action: 'organization_dashboard',
    description: 'Organization-wide analytics',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'analytics',
    action: 'unit_dashboard',
    description: 'Unit and Zone analytics',
    grants: { SUPER_ADMIN: org, COORDINATOR: ownUnit },
  },
  {
    resource: 'analytics',
    action: 'own_activity',
    description: 'A user’s own activity',
    grants: {
      SUPER_ADMIN: org,
      CONSULTANT: ownRecord,
      COORDINATOR: ownRecord,
      ZONE_LEADER: ownRecord,
    },
  },
  {
    resource: 'notification',
    action: 'read',
    description: 'Read own notifications',
    grants: allRoles(ownRecord),
  },
  {
    resource: 'notification',
    action: 'mark_read',
    description: 'Mark own notifications read',
    grants: allRoles(ownRecord),
  },
  {
    resource: 'notification_preference',
    action: 'update',
    description: 'Update own notification preferences',
    grants: allRoles(ownRecord),
  },
  {
    resource: 'audit_log',
    action: 'read',
    description: 'Read the audit log',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'sync_conflict',
    action: 'read',
    description: 'Read quarantined sync conflicts',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'sync_conflict',
    action: 'resolve',
    description: 'Resolve a quarantined sync conflict',
    grants: { SUPER_ADMIN: org },
  },
  {
    resource: 'sync',
    action: 'push',
    description: 'Push a sync batch',
    grants: {
      CONSULTANT: { resolver: 'own_audits', condition: 'intersected with assigned_units' },
      COORDINATOR: { resolver: 'own_audits', condition: 'intersected with own_unit' },
      ZONE_LEADER: { resolver: 'own_audits', condition: 'intersected with own_unit' },
    },
  },
  {
    resource: 'sync',
    action: 'pull',
    description: 'Pull a sync batch',
    grants: {
      CONSULTANT: { resolver: 'own_audits', condition: 'intersected with assigned_units' },
      COORDINATOR: { resolver: 'own_audits', condition: 'intersected with own_unit' },
      ZONE_LEADER: { resolver: 'own_audits', condition: 'intersected with own_unit' },
    },
  },

  // ------------------------------------------------------------------- Kaizen (R-48)
  // A Zone Leader's Kaizens are their own and nobody else's (owner, 2026-10-07): `own_record`
  // here means the actor is the author. The Coordinator reviews the Unit's; a Consultant
  // reads the Units they can reach. Migration 0044's policies say the same in SQL.
  {
    resource: 'kaizen',
    action: 'create',
    description: 'Create, edit and submit a Kaizen',
    grants: {
      ZONE_LEADER: {
        resolver: 'own_unit',
        condition: 'author only; edits while DRAFT or SENT_BACK',
      },
      // R-88: anyone in the Unit may record one. Theirs is approved on submit.
      COORDINATOR: { resolver: 'own_unit', condition: 'author only; approved on submit' },
      // R-95: a Consultant granted Kaizen files one in a Unit they are assigned to; the Unit's
      // Coordinator reviews it, as a Zone Leader's.
      CONSULTANT: { resolver: 'assigned_units', condition: 'author only; edits while DRAFT or SENT_BACK' },
    },
  },
  {
    resource: 'kaizen',
    action: 'read',
    description: 'Read Kaizens, their dashboard, analysis and export',
    grants: {
      CONSULTANT: assignedUnits,
      COORDINATOR: ownUnit,
      ZONE_LEADER: { resolver: 'own_record', condition: 'Kaizens they authored' },
    },
  },
  {
    resource: 'kaizen',
    action: 'review',
    description: 'Approve, send back or reject a submitted Kaizen',
    grants: { COORDINATOR: ownUnit },
  },
] as const;

/**
 * R-18: a Super Admin is refused nothing. Every permission any role holds is also his,
 * under `organization` — still a resolver through the same code path, never a bypass flag
 * (AZ-4). Written as a rule rather than sixteen more cells so a permission added later
 * cannot quietly lock him out. A cell that already names him (his own inbox) is kept.
 */
export const PERMISSION_MATRIX: readonly PermissionDefinition[] = DEFINITIONS.map((definition) =>
  definition.grants.SUPER_ADMIN
    ? definition
    : { ...definition, grants: { SUPER_ADMIN: org, ...definition.grants } },
);

/** `resource:action` for every permission in the matrix. */
export function permissionKeyOf(definition: PermissionDefinition): PermissionKey {
  return `${definition.resource}:${definition.action}` as PermissionKey;
}

const BY_KEY = new Map<string, PermissionDefinition>(
  PERMISSION_MATRIX.map((definition) => [permissionKeyOf(definition), definition]),
);

export function findPermission(key: string): PermissionDefinition | undefined {
  return BY_KEY.get(key);
}

/** The scope resolver a role holds for a permission, or `null` when it holds none. */
export function grantFor(role: Role, key: string): ScopeGrant | null {
  return BY_KEY.get(key)?.grants[role] ?? null;
}

/**
 * `grantFor`, for a person rather than a role: Kaizen is held only by a Super Admin and by
 * those a Super Admin granted it (0052). Every server check on a `kaizen:*` key goes
 * through here, so revoking access closes the REST routes, the sync push and the workers.
 */
export function grantForActor(actor: Pick<ActorContext, 'role' | 'kaizenAccess'>, key: string): ScopeGrant | null {
  if (key.startsWith('kaizen:') && !hasKaizenAccess(actor)) return null;
  return grantFor(actor.role, key);
}

export function hasKaizenAccess(actor: Pick<ActorContext, 'role' | 'kaizenAccess'>): boolean {
  return actor.role === 'SUPER_ADMIN' || actor.kaizenAccess === true;
}

/**
 * Who may grant or revoke someone's Kaizen (R-57), the way 5S access is managed: a Super
 * Admin for anyone but another Super Admin; a Coordinator who holds Kaizen for the Zone
 * Leaders of their Unit (the Unit is the `user:update` scope's to enforce). Never oneself.
 */
export function mayGrantKaizen(
  actor: Pick<ActorContext, 'role' | 'kaizenAccess'> & { userId: string },
  target: { id: string; role: Role },
): boolean {
  if (actor.userId === target.id) return false;
  if (actor.role === 'SUPER_ADMIN') return target.role !== 'SUPER_ADMIN';
  return actor.role === 'COORDINATOR' && actor.kaizenAccess === true && target.role === 'ZONE_LEADER';
}

/** Every permission key a role holds. Drives the `scope.permissions` list on `/auth/me`. */
export function permissionsForRole(role: Role): PermissionKey[] {
  return PERMISSION_MATRIX.filter((definition) => definition.grants[role] !== undefined).map(
    permissionKeyOf,
  );
}

export const ALL_PERMISSION_KEYS: readonly PermissionKey[] = PERMISSION_MATRIX.map(permissionKeyOf);
