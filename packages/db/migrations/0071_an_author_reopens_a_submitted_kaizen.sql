-- =============================================================================
-- 0071 — The author may take a submitted Kaizen back to edit it, twice (R-94)
--
-- Owner, 2026-11-30. An operator who reads the Kaizen Sheet PDF after submitting and finds a
-- mistake takes it back to DRAFT, fixes it and submits again, rather than waiting for the
-- Coordinator to send it back. Only while it awaits review (SUBMITTED), and at most twice.
--
-- Additive: one column with a default, and the transition trigger gains one edge. The
-- release before this one runs unchanged on it: it never writes `reopen_count`, and never
-- makes the new move.
--
--   SUBMITTED → DRAFT    the author, reopen_count + 1, never above 2, nothing else changed
--
-- The rest of the trigger is 0067's, unchanged.
-- =============================================================================

ALTER TABLE kaizen ADD COLUMN reopen_count smallint NOT NULL DEFAULT 0
  CHECK (reopen_count BETWEEN 0 AND 2);

CREATE OR REPLACE FUNCTION enforce_kaizen_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('APPROVED','REJECTED') THEN
    RAISE EXCEPTION 'Kaizen % is %: it does not change again', OLD.kaizen_no, OLD.status
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW.unit_id IS DISTINCT FROM OLD.unit_id
     OR NEW.author_user_id IS DISTINCT FROM OLD.author_user_id
     OR NEW.author_name IS DISTINCT FROM OLD.author_name
     OR NEW.kaizen_seq IS DISTINCT FROM OLD.kaizen_seq
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Kaizen %: its Unit, author and number are fixed', OLD.kaizen_no
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW.zone_id IS DISTINCT FROM OLD.zone_id THEN
    IF OLD.status NOT IN ('DRAFT','SENT_BACK') THEN
      RAISE EXCEPTION 'Kaizen % is %: its Zone is fixed', OLD.kaizen_no, OLD.status
        USING ERRCODE = 'restrict_violation';
    END IF;
    NEW.kaizen_no := kaizen_number(NEW.unit_id, NEW.zone_id, NEW.kaizen_seq);
  ELSIF NEW.kaizen_no IS DISTINCT FROM OLD.kaizen_no THEN
    RAISE EXCEPTION 'Kaizen %: its number is fixed', OLD.kaizen_no
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- R-94: the reopen count moves only with the reopen itself, by one.
  IF NEW.reopen_count IS DISTINCT FROM OLD.reopen_count
     AND NOT (OLD.status = 'SUBMITTED' AND NEW.status = 'DRAFT'
              AND NEW.reopen_count = OLD.reopen_count + 1) THEN
    RAISE EXCEPTION 'Kaizen %: its reopen count moves only when the author reopens it', OLD.kaizen_no
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF OLD.status = 'SUBMITTED'
     AND (to_jsonb(NEW) - ARRAY['status','updated_at','reopen_count']) IS DISTINCT FROM
         (to_jsonb(OLD) - ARRAY['status','updated_at','reopen_count']) THEN
    RAISE EXCEPTION 'Kaizen % is awaiting review: the sheet cannot be edited', OLD.kaizen_no
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
         (OLD.status IN ('DRAFT','SENT_BACK') AND NEW.status = 'SUBMITTED')
      OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('APPROVED','SENT_BACK','REJECTED'))
      OR (OLD.status = 'SUBMITTED' AND NEW.status = 'DRAFT'
          AND NEW.reopen_count = OLD.reopen_count + 1)
    ) THEN
      RAISE EXCEPTION 'Kaizen %: % → % is not a move', OLD.kaizen_no, OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.status = 'SUBMITTED' AND NEW.status <> 'DRAFT' AND NOT EXISTS (
      SELECT 1 FROM kaizen_review r
      WHERE r.kaizen_id = NEW.id
        AND r.decision::text = NEW.status::text
        AND r.created_at = now()
    ) THEN
      RAISE EXCEPTION 'Kaizen %: % needs its review written first', OLD.kaizen_no, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- The author's UPDATE now reaches their SUBMITTED row, so the reopen can be made. The
-- trigger above is what keeps the sheet frozen there: from SUBMITTED the author can only
-- move it to DRAFT with the count up by one. 0044's policy otherwise unchanged.
DROP POLICY kaizen_update ON kaizen;
CREATE POLICY kaizen_update ON kaizen FOR UPDATE
  USING (
    app_is_super_admin()
    OR (author_user_id = app_actor_id() AND status IN ('DRAFT','SENT_BACK','SUBMITTED'))
    OR (app_actor_role() = 'COORDINATOR' AND status = 'SUBMITTED'
        AND unit_id = ANY (app_actor_unit_ids()))
  )
  WITH CHECK (
    app_is_super_admin()
    OR author_user_id = app_actor_id()
    OR (app_actor_role() = 'COORDINATOR' AND unit_id = ANY (app_actor_unit_ids()))
  );
