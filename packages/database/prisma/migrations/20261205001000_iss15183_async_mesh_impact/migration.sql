ALTER TABLE "session_mesh_impact_facts" ADD COLUMN     "invalid_reason" TEXT;

ALTER TABLE "session_mesh_impact_state" ADD COLUMN     "applied_backfill_at" TIMESTAMP(3),
ADD COLUMN     "applied_backfill_metric" TEXT,
ADD COLUMN     "applied_backfill_source_key" TEXT,
ADD COLUMN     "rolled_up_at" TIMESTAMP(3);

CREATE TABLE "session_mesh_impact_applied_facts" (
    "invalid_reason" TEXT,
    "organization_id" UUID NOT NULL,
    "source_key" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "user_id" UUID,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "value" DECIMAL(24,6),
    "observations" INTEGER NOT NULL DEFAULT 1,
    "complete_observations" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_mesh_impact_applied_facts_pkey" PRIMARY KEY ("organization_id","source_key","metric")
);

CREATE TABLE "session_mesh_impact_dirty_facts" (
    "organization_id" UUID NOT NULL,
    "source_key" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "generation" BIGINT NOT NULL DEFAULT 1,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_mesh_impact_dirty_facts_pkey" PRIMARY KEY ("organization_id","source_key","metric")
);

-- index-lock-ok(session_mesh_impact_applied_facts): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
-- index-lock-ok(session_mesh_impact_dirty_facts): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
-- index-lock-ok(session_mesh_impact_facts): table is created by an earlier migration of this same unmerged ISS-15183 change, so the build locks only the rows written during this deploy's migration run, and CONCURRENTLY cannot be mixed with the trigger and function DDL this migration applies in one transaction
-- index-lock-ok(session_mesh_impact_state): table is created by an earlier migration of this same unmerged ISS-15183 change, so the build locks only the rows written during this deploy's migration run, and CONCURRENTLY cannot be mixed with the trigger and function DDL this migration applies in one transaction
CREATE INDEX IF NOT EXISTS "session_mesh_impact_applied_facts_organization_id_occurred__idx" ON "session_mesh_impact_applied_facts"("organization_id", "occurred_at");

CREATE INDEX IF NOT EXISTS "session_mesh_impact_applied_facts_organization_id_user_id_o_idx" ON "session_mesh_impact_applied_facts"("organization_id", "user_id", "occurred_at");

CREATE INDEX IF NOT EXISTS "session_mesh_impact_applied_facts_occurred_at_idx" ON "session_mesh_impact_applied_facts"("occurred_at");

CREATE INDEX IF NOT EXISTS "session_mesh_impact_applied_facts_invalid_reason_idx" ON "session_mesh_impact_applied_facts"("invalid_reason");

CREATE INDEX IF NOT EXISTS "session_mesh_impact_dirty_facts_requested_at_organization_i_idx" ON "session_mesh_impact_dirty_facts"("requested_at", "organization_id");

CREATE INDEX IF NOT EXISTS "session_mesh_impact_facts_invalid_reason_idx" ON "session_mesh_impact_facts"("invalid_reason");

CREATE INDEX IF NOT EXISTS "session_mesh_impact_state_applied_backfill_at_organization__idx" ON "session_mesh_impact_state"("applied_backfill_at", "organization_id");

ALTER TABLE "session_mesh_impact_applied_facts" ADD CONSTRAINT "session_mesh_impact_applied_facts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "session_mesh_impact_dirty_facts" ADD CONSTRAINT "session_mesh_impact_dirty_facts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

BEGIN;
LOCK TABLE session_mesh_impact_facts IN SHARE ROW EXCLUSIVE MODE;
DROP TRIGGER mesh_impact_fact_delta ON session_mesh_impact_facts;
TRUNCATE session_mesh_impact_buckets,session_mesh_impact_cache;
UPDATE session_mesh_impact_state SET rolled_up_at=NULL,applied_backfill_at=NULL,
  applied_backfill_source_key=NULL,applied_backfill_metric=NULL;
CREATE OR REPLACE FUNCTION mesh_impact_fact_delta() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record; direction integer; scope text;
BEGIN
  -- Parent deletion already removes every projection by its own FK cascade.
  -- Re-inserting a bucket from an AFTER DELETE fact would resurrect a child
  -- after the organization is gone and make ordinary tenant deletion fail.
  IF TG_OP='DELETE' AND NOT EXISTS(SELECT 1 FROM organizations WHERE id=OLD.organization_id) THEN RETURN NULL; END IF;
  FOR r IN SELECT * FROM jsonb_populate_recordset(NULL::session_mesh_impact_applied_facts,
      CASE TG_OP WHEN 'INSERT' THEN jsonb_build_array(to_jsonb(NEW))
      WHEN 'DELETE' THEN jsonb_build_array(to_jsonb(OLD))
      ELSE jsonb_build_array(to_jsonb(OLD), to_jsonb(NEW)) END)
  LOOP
    direction := CASE WHEN TG_OP = 'DELETE' OR
      (TG_OP = 'UPDATE' AND r IS NOT DISTINCT FROM OLD) THEN -1 ELSE 1 END;
    FOREACH scope IN ARRAY ARRAY['org', r.user_id::text] LOOP
      IF scope IS NULL THEN CONTINUE; END IF;
      INSERT INTO session_mesh_impact_buckets
        (organization_id,scope_key,bucket_at,metric,value,observations,complete_observations,updated_at)
      VALUES (r.organization_id,scope,date_trunc('hour',r.occurred_at),r.metric,
        direction * CASE WHEN r.complete_observations=r.observations THEN COALESCE(r.value,0) ELSE 0 END,direction * r.observations,direction * r.complete_observations,clock_timestamp())
      ON CONFLICT (organization_id,scope_key,bucket_at,metric) DO UPDATE SET
        value=session_mesh_impact_buckets.value+EXCLUDED.value,
        observations=session_mesh_impact_buckets.observations+EXCLUDED.observations,
        complete_observations=session_mesh_impact_buckets.complete_observations+EXCLUDED.complete_observations,
        updated_at=EXCLUDED.updated_at;
    END LOOP;
  END LOOP;
  IF TG_OP='DELETE' THEN
    UPDATE session_mesh_impact_state SET generation=generation+1 WHERE organization_id=OLD.organization_id;
  ELSE
    INSERT INTO session_mesh_impact_state(organization_id,generation,updated_at)
    VALUES(NEW.organization_id,1,clock_timestamp())
    ON CONFLICT(organization_id) DO UPDATE SET generation=session_mesh_impact_state.generation+1;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER mesh_impact_applied_fact_delta AFTER INSERT OR UPDATE OR DELETE
ON session_mesh_impact_applied_facts FOR EACH ROW EXECUTE FUNCTION mesh_impact_fact_delta();

CREATE FUNCTION mesh_impact_enqueue_fact() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  IF TG_OP='DELETE' AND NOT EXISTS(SELECT 1 FROM organizations WHERE id=OLD.organization_id) THEN RETURN NULL; END IF;
  FOR r IN SELECT DISTINCT * FROM jsonb_to_recordset(CASE TG_OP
    WHEN 'INSERT' THEN jsonb_build_array(to_jsonb(NEW))
    WHEN 'DELETE' THEN jsonb_build_array(to_jsonb(OLD))
    ELSE jsonb_build_array(to_jsonb(OLD),to_jsonb(NEW)) END)
    AS x(organization_id uuid,source_key text,metric text)
  LOOP
    INSERT INTO session_mesh_impact_dirty_facts(organization_id,source_key,metric)
      VALUES(r.organization_id,r.source_key,r.metric)
    ON CONFLICT(organization_id,source_key,metric) DO UPDATE
      SET generation=session_mesh_impact_dirty_facts.generation+1;
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER mesh_impact_enqueue_fact AFTER INSERT OR UPDATE OR DELETE
ON session_mesh_impact_facts FOR EACH ROW EXECUTE FUNCTION mesh_impact_enqueue_fact();

CREATE FUNCTION mesh_impact_apply_batch(page_size integer) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE mark record; desired session_mesh_impact_facts; processed integer:=0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('mesh-impact-apply',0)) THEN RETURN 0; END IF;
  IF page_size<1 OR page_size>500 THEN RAISE EXCEPTION 'Invalid Mesh impact apply budget'; END IF;
  FOR mark IN SELECT * FROM session_mesh_impact_dirty_facts
    ORDER BY requested_at,organization_id,source_key,metric
    LIMIT page_size FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO desired FROM session_mesh_impact_facts WHERE
      organization_id=mark.organization_id AND source_key=mark.source_key AND metric=mark.metric;
    IF FOUND THEN
      INSERT INTO session_mesh_impact_applied_facts
        (organization_id,source_key,metric,user_id,occurred_at,value,observations,complete_observations,updated_at,invalid_reason)
      VALUES(desired.organization_id,desired.source_key,desired.metric,desired.user_id,
        desired.occurred_at,desired.value,desired.observations,desired.complete_observations,desired.updated_at,desired.invalid_reason)
      ON CONFLICT(organization_id,source_key,metric) DO UPDATE SET
        user_id=EXCLUDED.user_id,occurred_at=EXCLUDED.occurred_at,value=EXCLUDED.value,
        observations=EXCLUDED.observations,complete_observations=EXCLUDED.complete_observations,
        updated_at=EXCLUDED.updated_at,invalid_reason=EXCLUDED.invalid_reason
      WHERE (session_mesh_impact_applied_facts.user_id,session_mesh_impact_applied_facts.occurred_at,
        session_mesh_impact_applied_facts.value,session_mesh_impact_applied_facts.observations,
        session_mesh_impact_applied_facts.complete_observations,session_mesh_impact_applied_facts.invalid_reason)
        IS DISTINCT FROM (EXCLUDED.user_id,EXCLUDED.occurred_at,EXCLUDED.value,EXCLUDED.observations,
          EXCLUDED.complete_observations,EXCLUDED.invalid_reason);
    ELSE
      DELETE FROM session_mesh_impact_applied_facts WHERE
        organization_id=mark.organization_id AND source_key=mark.source_key AND metric=mark.metric;
    END IF;
    DELETE FROM session_mesh_impact_dirty_facts WHERE organization_id=mark.organization_id
      AND source_key=mark.source_key AND metric=mark.metric AND generation=mark.generation;
    UPDATE session_mesh_impact_state SET rolled_up_at=clock_timestamp()
      WHERE organization_id=mark.organization_id AND NOT EXISTS (
        SELECT 1 FROM session_mesh_impact_dirty_facts WHERE organization_id=mark.organization_id
      );
    processed:=processed+1;
  END LOOP;
  RETURN processed;
END $$;
CREATE OR REPLACE FUNCTION mesh_impact_source_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' AND NOT EXISTS(SELECT 1 FROM organizations WHERE id=OLD.organization_id) THEN RETURN NULL; END IF;
  IF TG_OP='DELETE' THEN
    IF TG_TABLE_NAME='session_mesh_metric_events' THEN
      PERFORM mesh_impact_feedback_owner(OLD.organization_id,OLD.user_id,OLD.message_id);
      DELETE FROM session_mesh_impact_facts WHERE organization_id=OLD.organization_id AND source_key='feedback:'||OLD.id;
      RETURN NULL;
    END IF;
    DELETE FROM session_mesh_impact_facts WHERE organization_id=OLD.organization_id
      AND source_key=(CASE TG_TABLE_NAME WHEN 'session_mesh_messages' THEN 'message:' ELSE 'delivery:' END)||OLD.id;
    RETURN NULL;
  END IF;
  IF TG_OP='UPDATE' AND TG_TABLE_NAME='session_mesh_metric_events' THEN
    PERFORM mesh_impact_feedback_owner(OLD.organization_id,OLD.user_id,OLD.message_id);
  END IF;
  CASE TG_TABLE_NAME
    WHEN 'session_mesh_messages' THEN PERFORM mesh_impact_message(NEW.id);
    WHEN 'session_mesh_deliveries' THEN PERFORM mesh_impact_delivery(NEW.id);
    WHEN 'session_mesh_metric_events' THEN PERFORM mesh_impact_feedback(NEW.id);
  END CASE;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION mesh_impact_mark_usage(session_key uuid, event_at timestamp DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE i record; canonical_key uuid;
BEGIN
  SELECT COALESCE(canonical_copy_id,artifact_id) INTO canonical_key
    FROM session_detail WHERE artifact_id=session_key;
  FOR i IN SELECT id,organization_id,usage_dirty FROM session_mesh_avoidance_incidents
    WHERE (completing_session_id=session_key OR completing_session_id IN (
      SELECT artifact_id FROM session_detail
      WHERE artifact_id=canonical_key OR canonical_copy_id=canonical_key
    )) AND delivered_at IS NOT NULL
      AND EXISTS(SELECT 1 FROM organizations WHERE id=session_mesh_avoidance_incidents.organization_id)
      AND (event_at IS NULL OR (event_at>=stopped_at AND event_at<delivered_at))
      -- Coalesce a batch of late source rows. One generation advance fences
      -- the active reader; further writes cannot invalidate that reader twice.
      -- A pre-upgrade claim has no claim generation and remains conservative.
      AND (NOT usage_dirty OR (usage_claim_token IS NOT NULL AND
        (usage_claim_generation IS NULL OR usage_generation=usage_claim_generation)))
    FOR UPDATE
  LOOP
    UPDATE session_mesh_avoidance_incidents SET usage_dirty=true,
      usage_generation=usage_generation+1,usage_next_attempt_at=clock_timestamp() WHERE id=i.id;
  END LOOP;
END $$;


CREATE OR REPLACE FUNCTION mesh_impact_feedback(event_key uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE e session_mesh_metric_events; amount numeric; invalid boolean:=false;
BEGIN
  SELECT * INTO e FROM session_mesh_metric_events WHERE id=event_key;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM mesh_impact_feedback_owner(e.organization_id,e.user_id,e.message_id);
  IF e.user_id IS NULL OR e.event_type NOT IN ('delivery_useful','delivery_not_useful','delivery_cant_tell','conflict_resolved','coordination_overhead') THEN
    DELETE FROM session_mesh_impact_facts WHERE organization_id=e.organization_id
      AND source_key='feedback:'||e.id AND metric='estimatedTimeSavedMinutes';
    RETURN;
  END IF;
  IF e.metadata ? 'estimatedTimeSavedMinutes' THEN
    invalid:=jsonb_typeof(e.metadata->'estimatedTimeSavedMinutes') NOT IN ('number','null');
  END IF;
  IF jsonb_typeof(e.metadata->'estimatedTimeSavedMinutes')='number' THEN
    amount:=(e.metadata->>'estimatedTimeSavedMinutes')::numeric;
    invalid:=amount<0 OR amount>10000 OR amount::text IN ('NaN','Infinity','-Infinity');
  END IF;
  IF invalid THEN
    PERFORM mesh_impact_put(e.organization_id,'feedback:'||e.id,'estimatedTimeSavedMinutes',e.user_id,e.created_at,NULL,1,0);
    UPDATE session_mesh_impact_facts SET invalid_reason='invalid_time_attribution'
      WHERE organization_id=e.organization_id AND source_key='feedback:'||e.id AND metric='estimatedTimeSavedMinutes'
        AND invalid_reason IS DISTINCT FROM 'invalid_time_attribution';
  ELSIF amount IS NOT NULL THEN
    PERFORM mesh_impact_put(e.organization_id,'feedback:'||e.id,'estimatedTimeSavedMinutes',e.user_id,e.created_at,amount);
    UPDATE session_mesh_impact_facts SET invalid_reason=NULL
      WHERE organization_id=e.organization_id AND source_key='feedback:'||e.id AND metric='estimatedTimeSavedMinutes'
        AND invalid_reason IS NOT NULL;
  ELSE
    DELETE FROM session_mesh_impact_facts WHERE organization_id=e.organization_id
      AND source_key='feedback:'||e.id AND metric='estimatedTimeSavedMinutes';
  END IF;
END $$;
COMMIT;
