-- =============================================================================
-- 0072 — The author may also take an approved Kaizen back to edit it (R-94)
--
-- Owner, 2026-11-30, after 0071. The reopen reaches APPROVED as well as SUBMITTED, within
-- the same two: an approved Kaizen goes back to DRAFT, and on resubmitting the Coordinator
-- reviews it again. REJECTED stays final. The approval's review row stays (kaizen_review is
-- append-only); the next approval's date is the one sustain checks count from.
--
--   SUBMITTED | APPROVED → DRAFT    the author, reopen_count + 1, never above 2, nothing else
--
-- 0071's column and CHECK are unchanged; its trigger and policy are replaced.
-- =============================================================================

CREATE OR REPLACE FUNCTION enforce_kaizen_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  reopening boolean := OLD.status IN ('SUBMITTED','APPROVED')
    AND NEW.status = 'DRAFT'
    AND NEW.reopen_count = OLD.reopen_count + 1;
BEGIN
  IF OLD.status = 'REJECTED' OR (OLD.status = 'APPROVED' AND NOT reopening) THEN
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

  -- The reopen count moves only with the reopen itself, by one.
  IF NEW.reopen_count IS DISTINCT FROM OLD.reopen_count AND NOT reopening THEN
    RAISE EXCEPTION 'Kaizen %: its reopen count moves only when the author reopens it', OLD.kaizen_no
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- Awaiting review or approved, the sheet is frozen: only the reopen's own columns move.
  IF OLD.status IN ('SUBMITTED','APPROVED')
     AND (to_jsonb(NEW) - ARRAY['status','updated_at','reopen_count']) IS DISTINCT FROM
         (to_jsonb(OLD) - ARRAY['status','updated_at','reopen_count']) THEN
    RAISE EXCEPTION 'Kaizen % is %: the sheet cannot be edited', OLD.kaizen_no,
      CASE OLD.status WHEN 'SUBMITTED' THEN 'awaiting review' ELSE 'approved' END
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
         (OLD.status IN ('DRAFT','SENT_BACK') AND NEW.status = 'SUBMITTED')
      OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('APPROVED','SENT_BACK','REJECTED'))
      OR reopening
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

-- The author's UPDATE reaches their APPROVED row too, for the reopen; the trigger above
-- keeps everything else about it fixed.
DROP POLICY kaizen_update ON kaizen;
CREATE POLICY kaizen_update ON kaizen FOR UPDATE
  USING (
    app_is_super_admin()
    OR (author_user_id = app_actor_id() AND status IN ('DRAFT','SENT_BACK','SUBMITTED','APPROVED'))
    OR (app_actor_role() = 'COORDINATOR' AND status = 'SUBMITTED'
        AND unit_id = ANY (app_actor_unit_ids()))
  )
  WITH CHECK (
    app_is_super_admin()
    OR author_user_id = app_actor_id()
    OR (app_actor_role() = 'COORDINATOR' AND unit_id = ANY (app_actor_unit_ids()))
  );
