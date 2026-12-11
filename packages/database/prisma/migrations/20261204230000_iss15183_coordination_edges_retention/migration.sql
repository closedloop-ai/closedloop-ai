ALTER TABLE "session_mesh_messages" ADD COLUMN     "author_identity" JSONB;

CREATE TABLE "session_mesh_coordination_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "author_user_id" UUID NOT NULL,
    "author_agent_id" TEXT NOT NULL,
    "author_identity" JSONB NOT NULL,
    "recipient_user_id" UUID NOT NULL,
    "recipient_agent_id" TEXT NOT NULL,
    "recipient_identity" JSONB NOT NULL,
    "observed_at" TIMESTAMP(3) NOT NULL,
    "latest_observed_at" TIMESTAMP(3) NOT NULL,
    "evidence_kind" TEXT NOT NULL,
    "evidence_message_id" UUID,
    "source_artifact_id" UUID,
    "target_artifact_id" UUID,
    "artifact_link_id" UUID,
    "resolved_at" TIMESTAMP(3),
    "resolution" TEXT,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evidence_invalid" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_mesh_coordination_events_pkey" PRIMARY KEY ("id")
);

-- index-lock-ok(session_mesh_coordination_events): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
-- index-lock-ok(session_mesh_impact_facts): table is created by an earlier migration of this same unmerged ISS-15183 change, so the build locks only the rows written during this deploy's migration run, and CONCURRENTLY cannot be mixed with the trigger and function DDL this migration applies in one transaction
-- index-lock-ok(session_mesh_impact_buckets): table is created by an earlier migration of this same unmerged ISS-15183 change, so the build locks only the rows written during this deploy's migration run, and CONCURRENTLY cannot be mixed with the trigger and function DDL this migration applies in one transaction
-- index-lock-ok(session_mesh_avoidance_incidents): table is created by an earlier migration of this same unmerged ISS-15183 change, so the build locks only the rows written during this deploy's migration run, and CONCURRENTLY cannot be mixed with the trigger and function DDL this migration applies in one transaction
-- index-lock-ok(session_mesh_target_conflict_observations): table is created by an earlier migration of this same unmerged ISS-15183 change, so the build locks only the rows written during this deploy's migration run, and CONCURRENTLY cannot be mixed with the trigger and function DDL this migration applies in one transaction
CREATE INDEX IF NOT EXISTS "session_mesh_coordination_events_resolved_at_next_attempt_a_idx" ON "session_mesh_coordination_events"("resolved_at", "next_attempt_at", "id");

CREATE INDEX IF NOT EXISTS "session_mesh_coordination_events_evidence_invalid_id_idx" ON "session_mesh_coordination_events"("evidence_invalid", "id");

CREATE INDEX IF NOT EXISTS "session_mesh_coordination_events_latest_observed_at_id_idx" ON "session_mesh_coordination_events"("latest_observed_at", "id");

CREATE UNIQUE INDEX IF NOT EXISTS "session_mesh_coordination_events_organization_id_delivery_i_key" ON "session_mesh_coordination_events"("organization_id", "delivery_id");

CREATE INDEX IF NOT EXISTS "session_mesh_impact_facts_occurred_at_idx" ON "session_mesh_impact_facts"("occurred_at");

CREATE INDEX IF NOT EXISTS "session_mesh_impact_buckets_bucket_at_idx" ON "session_mesh_impact_buckets"("bucket_at");

CREATE INDEX IF NOT EXISTS "session_mesh_avoidance_incidents_delivered_at_id_idx" ON "session_mesh_avoidance_incidents"("delivered_at", "id");

CREATE INDEX IF NOT EXISTS "session_mesh_avoidance_incidents_stopped_at_id_idx" ON "session_mesh_avoidance_incidents"("stopped_at", "id");

CREATE INDEX IF NOT EXISTS "session_mesh_target_conflict_observations_observed_at_id_idx" ON "session_mesh_target_conflict_observations"("observed_at", "id");

ALTER TABLE "session_mesh_coordination_events" ADD CONSTRAINT "session_mesh_coordination_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE session_mesh_avoidance_incidents ADD COLUMN usage_claim_generation BIGINT;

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
    IF NOT i.usage_dirty THEN
      UPDATE session_mesh_impact_state SET generation=generation+1 WHERE organization_id=i.organization_id;
    END IF;
  END LOOP;
END $$;

ALTER TABLE session_mesh_avoidance_incidents ADD CONSTRAINT mesh_avoidance_coverage_values_check CHECK (
  usage_units>=0
  AND (unpriced_tokens IS NULL OR (unpriced_tokens>=0 AND unpriced_tokens<=9007199254740991 AND unpriced_tokens=trunc(unpriced_tokens)))
  AND (estimated_allocation_tokens IS NULL OR (estimated_allocation_tokens>=0 AND estimated_allocation_tokens<=9007199254740991 AND estimated_allocation_tokens=trunc(estimated_allocation_tokens)))
  AND (delivered_at IS NULL OR delivered_at>stopped_at)
);

CREATE FUNCTION mesh_impact_session_identity_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND (OLD.canonical_copy_id,OLD.harness,OLD.external_session_id)
    IS NOT DISTINCT FROM (NEW.canonical_copy_id,NEW.harness,NEW.external_session_id)
    THEN RETURN NULL; END IF;
  IF TG_OP IN ('DELETE','UPDATE') THEN
    PERFORM mesh_impact_mark_usage(OLD.artifact_id);
    IF OLD.canonical_copy_id IS NOT NULL THEN PERFORM mesh_impact_mark_usage(OLD.canonical_copy_id); END IF;
  END IF;
  IF TG_OP IN ('INSERT','UPDATE') THEN
    PERFORM mesh_impact_mark_usage(NEW.artifact_id);
    IF NEW.canonical_copy_id IS NOT NULL THEN PERFORM mesh_impact_mark_usage(NEW.canonical_copy_id); END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER mesh_impact_session_identity_changed AFTER INSERT OR UPDATE OR DELETE ON session_detail
FOR EACH ROW EXECUTE FUNCTION mesh_impact_session_identity_changed();

CREATE FUNCTION mesh_impact_organization_created() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO session_mesh_impact_state(organization_id,producer_started_at)
  VALUES(NEW.id,clock_timestamp()) ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER mesh_impact_organization_created AFTER INSERT ON organizations
FOR EACH ROW EXECUTE FUNCTION mesh_impact_organization_created();
