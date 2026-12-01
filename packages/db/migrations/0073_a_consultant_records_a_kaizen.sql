-- =============================================================================
-- 0073 — A Consultant granted Kaizen may record one (R-95)
--
-- Owner, 2026-12-01. Kaizen access was already the Super Admin's to grant a Consultant
-- (R-57, 0052), but the role could only read Kaizens. Now a Consultant who holds it may
-- author one in a Unit they are assigned to: `app_actor_unit_ids()`, the same reach they have
-- for audits and for reading Kaizens. The Unit's Coordinator reviews it, as a Zone Leader's.
--
-- Only the insert policy changes: the author's update, photo and reopen policies already
-- follow `author_user_id`, and 0052's RESTRICTIVE policies still require the access grant.
-- 0067's policy otherwise unchanged.
-- =============================================================================

DROP POLICY kaizen_insert ON kaizen;
CREATE POLICY kaizen_insert ON kaizen FOR INSERT
  WITH CHECK (
    author_user_id = app_actor_id()
    AND (
      app_is_super_admin()
      OR (app_actor_role() IN ('ZONE_LEADER','COORDINATOR','CONSULTANT') AND unit_id = ANY (app_actor_unit_ids()))
    )
  );
