CREATE TABLE "session_mesh_impact_facts" (
    "organization_id" UUID NOT NULL,
    "source_key" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "user_id" UUID,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "value" DECIMAL(24,6),
    "observations" INTEGER NOT NULL DEFAULT 1,
    "complete_observations" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_mesh_impact_facts_pkey" PRIMARY KEY ("organization_id","source_key","metric")
);

CREATE TABLE "session_mesh_impact_buckets" (
    "organization_id" UUID NOT NULL,
    "scope_key" TEXT NOT NULL,
    "bucket_at" TIMESTAMP(3) NOT NULL,
    "metric" TEXT NOT NULL,
    "value" DECIMAL(24,6) NOT NULL DEFAULT 0,
    "observations" INTEGER NOT NULL DEFAULT 0,
    "complete_observations" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_mesh_impact_buckets_pkey" PRIMARY KEY ("organization_id","scope_key","bucket_at","metric")
);

CREATE TABLE "session_mesh_impact_cache" (
    "organization_id" UUID NOT NULL,
    "cache_key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "generation" BIGINT NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_mesh_impact_cache_pkey" PRIMARY KEY ("organization_id","cache_key")
);

CREATE TABLE "session_mesh_impact_state" (
    "organization_id" UUID NOT NULL,
    "coverage_from" TIMESTAMP(3),
    "producer_started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "generation" BIGINT NOT NULL DEFAULT 0,
    "backfill_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cursors" JSONB NOT NULL DEFAULT '{}',
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_mesh_impact_state_pkey" PRIMARY KEY ("organization_id")
);

CREATE TABLE "session_mesh_avoidance_incidents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "work_scope" TEXT NOT NULL,
    "stopped_agent_id" TEXT NOT NULL,
    "completing_agent_id" TEXT NOT NULL,
    "intervention_message_id" UUID NOT NULL,
    "stopped_at" TIMESTAMP(3) NOT NULL,
    "completing_session_id" UUID,
    "completing_external_session_id" TEXT,
    "completing_harness" TEXT,
    "completing_user_id" UUID,
    "work_artifact_id" UUID,
    "outcome_message_id" UUID,
    "delivered_at" TIMESTAMP(3),
    "measured_tokens" DECIMAL(24,0),
    "measured_cost_usd" DECIMAL(24,6),
    "usage_units" INTEGER NOT NULL DEFAULT 0,
    "unpriced_tokens" DECIMAL(24,0),
    "estimated_allocation_tokens" DECIMAL(24,0),
    "usage_dirty" BOOLEAN NOT NULL DEFAULT true,
    "usage_generation" BIGINT NOT NULL DEFAULT 0,
    "usage_claimed_until" TIMESTAMP(3),
    "usage_claim_token" UUID,
    "usage_next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evidence" JSONB NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'stop-delivery-proven-allocation-v1',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_mesh_avoidance_incidents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "session_mesh_target_conflict_states" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "pull_request_detail_id" UUID NOT NULL,
    "target_ref" TEXT NOT NULL,
    "head_sha" TEXT NOT NULL,
    "target_sha" TEXT NOT NULL,
    "last_state" TEXT NOT NULL,
    "last_pr_state" TEXT NOT NULL,
    "last_observed_at" TIMESTAMP(3) NOT NULL,
    "coverage_started_at" TIMESTAMP(3) NOT NULL,
    "open_episode_key" UUID,
    "open_episode_started_at" TIMESTAMP(3),
    "gap_since" TIMESTAMP(3),

    CONSTRAINT "session_mesh_target_conflict_states_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "session_mesh_target_conflict_observations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "pull_request_detail_id" UUID NOT NULL,
    "provider_pull_request_id" TEXT NOT NULL,
    "target_ref" TEXT NOT NULL,
    "head_sha" TEXT NOT NULL,
    "target_sha" TEXT NOT NULL,
    "observed_at" TIMESTAMP(3) NOT NULL,
    "state" TEXT NOT NULL,
    "pr_state" TEXT NOT NULL,
    "episode_key" UUID,
    "episode_started" BOOLEAN NOT NULL,
    "coverage_gap" BOOLEAN NOT NULL,

    CONSTRAINT "session_mesh_target_conflict_observations_pkey" PRIMARY KEY ("id")
);

-- index-lock-ok(session_mesh_impact_facts): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
-- index-lock-ok(session_mesh_impact_cache): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
-- index-lock-ok(session_mesh_impact_state): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
-- index-lock-ok(session_mesh_avoidance_incidents): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
-- index-lock-ok(session_mesh_target_conflict_states): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
-- index-lock-ok(session_mesh_target_conflict_observations): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "session_mesh_impact_facts_organization_id_occurred_at_idx" ON "session_mesh_impact_facts"("organization_id", "occurred_at");

CREATE INDEX IF NOT EXISTS "session_mesh_impact_facts_organization_id_user_id_occurred__idx" ON "session_mesh_impact_facts"("organization_id", "user_id", "occurred_at");

CREATE INDEX IF NOT EXISTS "session_mesh_impact_cache_expires_at_idx" ON "session_mesh_impact_cache"("expires_at");

CREATE INDEX IF NOT EXISTS "session_mesh_impact_state_coverage_from_backfill_at_organiz_idx" ON "session_mesh_impact_state"("coverage_from", "backfill_at", "organization_id");

CREATE INDEX IF NOT EXISTS "session_mesh_avoidance_incidents_organization_id_delivered__idx" ON "session_mesh_avoidance_incidents"("organization_id", "delivered_at");

CREATE INDEX IF NOT EXISTS "session_mesh_avoidance_incidents_completing_session_id_deli_idx" ON "session_mesh_avoidance_incidents"("completing_session_id", "delivered_at");

CREATE INDEX IF NOT EXISTS "session_mesh_avoidance_incidents_usage_dirty_usage_next_att_idx" ON "session_mesh_avoidance_incidents"("usage_dirty", "usage_next_attempt_at");

CREATE INDEX IF NOT EXISTS "session_mesh_avoidance_incidents_organization_id_usage_dirt_idx" ON "session_mesh_avoidance_incidents"("organization_id", "usage_dirty", "user_id");

CREATE UNIQUE INDEX IF NOT EXISTS "session_mesh_avoidance_incidents_organization_id_work_scope_key" ON "session_mesh_avoidance_incidents"("organization_id", "work_scope", "stopped_agent_id", "completing_agent_id");

CREATE UNIQUE INDEX IF NOT EXISTS "session_mesh_target_conflict_states_organization_id_pull_re_key" ON "session_mesh_target_conflict_states"("organization_id", "pull_request_detail_id");

CREATE INDEX IF NOT EXISTS "session_mesh_target_conflict_observations_organization_id_o_idx" ON "session_mesh_target_conflict_observations"("organization_id", "observed_at");

CREATE UNIQUE INDEX IF NOT EXISTS "session_mesh_target_conflict_observations_organization_id_p_key" ON "session_mesh_target_conflict_observations"("organization_id", "pull_request_detail_id", "observed_at");

ALTER TABLE "session_mesh_impact_facts" ADD CONSTRAINT "session_mesh_impact_facts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "session_mesh_impact_buckets" ADD CONSTRAINT "session_mesh_impact_buckets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "session_mesh_impact_cache" ADD CONSTRAINT "session_mesh_impact_cache_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "session_mesh_impact_state" ADD CONSTRAINT "session_mesh_impact_state_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "session_mesh_avoidance_incidents" ADD CONSTRAINT "session_mesh_avoidance_incidents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "session_mesh_target_conflict_states" ADD CONSTRAINT "session_mesh_target_conflict_states_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "session_mesh_target_conflict_states" ADD CONSTRAINT "session_mesh_target_conflict_states_organization_id_pull_r_fkey" FOREIGN KEY ("organization_id", "pull_request_detail_id") REFERENCES "pull_request_detail"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "session_mesh_target_conflict_observations" ADD CONSTRAINT "session_mesh_target_conflict_observations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "session_mesh_target_conflict_observations" ADD CONSTRAINT "session_mesh_target_conflict_observations_organization_id__fkey" FOREIGN KEY ("organization_id", "pull_request_detail_id") REFERENCES "pull_request_detail"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


CREATE FUNCTION mesh_impact_fact_delta() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record; direction integer; scope text;
BEGIN
  -- Parent deletion already removes every projection by its own FK cascade.
  -- Re-inserting a bucket from an AFTER DELETE fact would resurrect a child
  -- after the organization is gone and make ordinary tenant deletion fail.
  IF TG_OP='DELETE' AND NOT EXISTS(SELECT 1 FROM organizations WHERE id=OLD.organization_id) THEN RETURN NULL; END IF;
  FOR r IN SELECT * FROM jsonb_populate_recordset(NULL::session_mesh_impact_facts,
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
        direction * COALESCE(r.value,0),direction * r.observations,direction * r.complete_observations,clock_timestamp())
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
CREATE TRIGGER mesh_impact_fact_delta AFTER INSERT OR UPDATE OR DELETE ON session_mesh_impact_facts
FOR EACH ROW EXECUTE FUNCTION mesh_impact_fact_delta();

CREATE FUNCTION mesh_impact_put(org uuid, source text, metric_name text, actor uuid,
  happened timestamp, amount numeric, samples integer DEFAULT 1, complete integer DEFAULT 1)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO session_mesh_impact_facts
    (organization_id,source_key,metric,user_id,occurred_at,value,observations,complete_observations,updated_at)
  VALUES (org,source,metric_name,actor,happened,amount,samples,complete,clock_timestamp())
  ON CONFLICT (organization_id,source_key,metric) DO UPDATE SET
    user_id=EXCLUDED.user_id,occurred_at=EXCLUDED.occurred_at,value=EXCLUDED.value,
    observations=EXCLUDED.observations,complete_observations=EXCLUDED.complete_observations,updated_at=EXCLUDED.updated_at
  WHERE (session_mesh_impact_facts.user_id,session_mesh_impact_facts.occurred_at,
    session_mesh_impact_facts.value,session_mesh_impact_facts.observations,session_mesh_impact_facts.complete_observations)
    IS DISTINCT FROM (EXCLUDED.user_id,EXCLUDED.occurred_at,EXCLUDED.value,EXCLUDED.observations,EXCLUDED.complete_observations);
$$;

CREATE FUNCTION mesh_impact_message(message_key uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE m session_mesh_messages;
BEGIN
  SELECT * INTO m FROM session_mesh_messages WHERE id=message_key;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM mesh_impact_put(m.organization_id,'message:'||m.id,'messages',m.author_user_id,m.created_at,1);
END $$;

CREATE FUNCTION mesh_impact_delivery(delivery_key uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d session_mesh_deliveries;
BEGIN
  SELECT * INTO d FROM session_mesh_deliveries WHERE id=delivery_key;
  IF NOT FOUND THEN RETURN; END IF;
  IF (jsonb_typeof(d.relevance->'pathOverlap')='array' AND jsonb_array_length(d.relevance->'pathOverlap')>0)
    OR (jsonb_typeof(d.relevance->'symbolOverlap')='array' AND jsonb_array_length(d.relevance->'symbolOverlap')>0) THEN
    PERFORM mesh_impact_put(d.organization_id,'delivery:'||d.id,'collisions',d.recipient_user_id,d.queued_at,1);
  ELSE
    DELETE FROM session_mesh_impact_facts WHERE organization_id=d.organization_id
      AND source_key='delivery:'||d.id AND metric='collisions';
  END IF;
  IF d.delivered_at IS NOT NULL AND EXISTS (SELECT 1 FROM session_mesh_metric_events e
    WHERE e.organization_id=d.organization_id AND e.message_id=d.message_id
      AND e.user_id=d.recipient_user_id AND e.event_type='conflict_resolved') THEN
    PERFORM mesh_impact_put(d.organization_id,'delivery:'||d.id,'reportedConflictsResolved',d.recipient_user_id,d.delivered_at,1);
  ELSE
    DELETE FROM session_mesh_impact_facts WHERE organization_id=d.organization_id
      AND source_key='delivery:'||d.id AND metric='reportedConflictsResolved';
  END IF;
END $$;

CREATE FUNCTION mesh_impact_feedback_owner(org uuid, recipient uuid, message_key uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d record;
BEGIN
  IF recipient IS NULL OR message_key IS NULL THEN RETURN; END IF;
  FOR d IN SELECT id FROM session_mesh_deliveries WHERE organization_id=org
      AND message_id=message_key AND recipient_user_id=recipient LOOP
    PERFORM mesh_impact_delivery(d.id);
  END LOOP;
END $$;

CREATE FUNCTION mesh_impact_feedback(event_key uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE e session_mesh_metric_events;
BEGIN
  SELECT * INTO e FROM session_mesh_metric_events WHERE id=event_key;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM mesh_impact_feedback_owner(e.organization_id,e.user_id,e.message_id);
  IF e.user_id IS NULL OR e.event_type NOT IN ('delivery_useful','delivery_not_useful','delivery_cant_tell','conflict_resolved','coordination_overhead') THEN RETURN; END IF;
  IF e.metadata ? 'estimatedTimeSavedMinutes' AND jsonb_typeof(e.metadata->'estimatedTimeSavedMinutes') NOT IN ('number','null') THEN
    RAISE EXCEPTION 'Invalid persisted Session Mesh time attribution';
  END IF;
  IF jsonb_typeof(e.metadata->'estimatedTimeSavedMinutes')='number' THEN
    PERFORM mesh_impact_put(e.organization_id,'feedback:'||e.id,'estimatedTimeSavedMinutes',e.user_id,
      e.created_at,(e.metadata->>'estimatedTimeSavedMinutes')::numeric);
  ELSE
    DELETE FROM session_mesh_impact_facts WHERE organization_id=e.organization_id
      AND source_key='feedback:'||e.id AND metric='estimatedTimeSavedMinutes';
  END IF;
END $$;

CREATE FUNCTION mesh_impact_source_changed() RETURNS trigger LANGUAGE plpgsql AS $$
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
  INSERT INTO session_mesh_impact_state(organization_id,updated_at) VALUES(NEW.organization_id,clock_timestamp()) ON CONFLICT DO NOTHING;
  CASE TG_TABLE_NAME
    WHEN 'session_mesh_messages' THEN PERFORM mesh_impact_message(NEW.id);
    WHEN 'session_mesh_deliveries' THEN PERFORM mesh_impact_delivery(NEW.id);
    WHEN 'session_mesh_metric_events' THEN PERFORM mesh_impact_feedback(NEW.id);
  END CASE;
  RETURN NULL;
END $$;
CREATE TRIGGER mesh_impact_message_changed AFTER INSERT OR UPDATE OR DELETE ON session_mesh_messages
FOR EACH ROW EXECUTE FUNCTION mesh_impact_source_changed();
CREATE TRIGGER mesh_impact_delivery_changed AFTER INSERT OR UPDATE OR DELETE ON session_mesh_deliveries
FOR EACH ROW EXECUTE FUNCTION mesh_impact_source_changed();
CREATE TRIGGER mesh_impact_feedback_changed AFTER INSERT OR UPDATE OR DELETE ON session_mesh_metric_events
FOR EACH ROW EXECUTE FUNCTION mesh_impact_source_changed();

INSERT INTO session_mesh_impact_state(organization_id,updated_at)
SELECT id,CURRENT_TIMESTAMP FROM organizations ON CONFLICT DO NOTHING;

CREATE FUNCTION mesh_impact_mark_usage(session_key uuid, event_at timestamp DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE i record;
BEGIN
  FOR i IN SELECT id,organization_id,usage_dirty FROM session_mesh_avoidance_incidents
    WHERE completing_session_id=session_key AND delivered_at IS NOT NULL
      AND EXISTS(SELECT 1 FROM organizations WHERE id=session_mesh_avoidance_incidents.organization_id)
      AND (event_at IS NULL OR (event_at>=stopped_at AND event_at<delivered_at))
    FOR UPDATE
  LOOP
    UPDATE session_mesh_avoidance_incidents SET usage_dirty=true,
      usage_generation=usage_generation+1,usage_next_attempt_at=clock_timestamp() WHERE id=i.id;
    IF NOT i.usage_dirty THEN
      UPDATE session_mesh_impact_state SET generation=generation+1 WHERE organization_id=i.organization_id;
    END IF;
  END LOOP;
END $$;

CREATE FUNCTION mesh_impact_usage_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE','UPDATE') THEN PERFORM mesh_impact_mark_usage(OLD.agent_session_id,OLD.event_created_at); END IF;
  IF TG_OP IN ('INSERT','UPDATE') THEN PERFORM mesh_impact_mark_usage(NEW.agent_session_id,NEW.event_created_at); END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER mesh_impact_usage_changed AFTER INSERT OR UPDATE OR DELETE ON agent_session_token_events
FOR EACH ROW EXECUTE FUNCTION mesh_impact_usage_changed();

CREATE FUNCTION mesh_impact_proof_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE','UPDATE') THEN PERFORM mesh_impact_mark_usage(OLD.agent_session_id); END IF;
  IF TG_OP IN ('INSERT','UPDATE') THEN PERFORM mesh_impact_mark_usage(NEW.agent_session_id); END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER mesh_impact_operation_evidence_changed AFTER INSERT OR UPDATE OR DELETE ON agent_session_operation_evidence
FOR EACH ROW EXECUTE FUNCTION mesh_impact_proof_changed();
CREATE TRIGGER mesh_impact_activity_segment_changed AFTER INSERT OR UPDATE OR DELETE ON agent_session_activity_segments
FOR EACH ROW EXECUTE FUNCTION mesh_impact_proof_changed();

CREATE FUNCTION mesh_impact_incident_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source text; prevented numeric;
BEGIN
  IF TG_OP='DELETE' THEN
    DELETE FROM session_mesh_impact_facts WHERE organization_id=OLD.organization_id AND source_key='incident:'||OLD.id;
    RETURN NULL;
  END IF;
  IF NEW.delivered_at IS NULL THEN RETURN NULL; END IF;
  source:='incident:'||NEW.id;
  PERFORM mesh_impact_put(NEW.organization_id,source,'avoidedWorkIncidents',NEW.user_id,NEW.delivered_at,1);
  PERFORM mesh_impact_put(NEW.organization_id,source,'estimatedAvoidedTokens',NEW.user_id,NEW.delivered_at,
    NEW.measured_tokens,1,CASE WHEN NEW.measured_tokens IS NOT NULL AND NOT NEW.usage_dirty THEN 1 ELSE 0 END);
  PERFORM mesh_impact_put(NEW.organization_id,source,'estimatedAvoidedCostUsd',NEW.user_id,NEW.delivered_at,
    NEW.measured_cost_usd,1,CASE WHEN NEW.measured_cost_usd IS NOT NULL AND NOT NEW.usage_dirty THEN 1 ELSE 0 END);
  IF jsonb_typeof(NEW.evidence->'estimatedConflictsPrevented')='number' THEN
    prevented := (NEW.evidence->>'estimatedConflictsPrevented')::numeric;
    IF prevented<0 OR prevented<>trunc(prevented) OR prevented>10000 THEN RAISE EXCEPTION 'Invalid persisted Session Mesh conflict estimate'; END IF;
    PERFORM mesh_impact_put(NEW.organization_id,source,'estimatedConflictsPrevented',NEW.user_id,NEW.delivered_at,prevented);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER mesh_impact_incident_changed AFTER INSERT OR UPDATE OR DELETE ON session_mesh_avoidance_incidents
FOR EACH ROW EXECUTE FUNCTION mesh_impact_incident_changed();

ALTER TABLE session_mesh_impact_facts ADD CONSTRAINT mesh_impact_fact_values_check CHECK (
  (value IS NULL OR (value>=0 AND value<=9007199254740991 AND value::text NOT IN ('NaN','Infinity','-Infinity')))
  AND observations>=0 AND complete_observations>=0 AND complete_observations<=observations
  AND (metric NOT IN ('messages','collisions','avoidedWorkIncidents','estimatedAvoidedTokens','reportedConflictsResolved','targetConflictEpisodes','estimatedConflictsPrevented')
    OR value IS NULL OR value=trunc(value))
);
ALTER TABLE session_mesh_avoidance_incidents ADD CONSTRAINT mesh_avoidance_measured_values_check CHECK (
  (measured_tokens IS NULL OR (measured_tokens>=0 AND measured_tokens<=9007199254740991 AND measured_tokens=trunc(measured_tokens)))
  AND (measured_cost_usd IS NULL OR (measured_cost_usd>=0 AND measured_cost_usd<=9007199254740991 AND measured_cost_usd::text NOT IN ('NaN','Infinity','-Infinity')))
);
