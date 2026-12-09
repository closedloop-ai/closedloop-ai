
\set ON_ERROR_STOP on

DROP TABLE IF EXISTS agent_session_events, session_transcript, session_detail, artifacts CASCADE;

CREATE TABLE artifacts (
  id              uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  project_id      uuid,
  name            text NOT NULL,
  type            text NOT NULL,
  status          text NOT NULL,
  assignee_id     uuid
);

CREATE TABLE session_detail (
  artifact_id          uuid PRIMARY KEY REFERENCES artifacts(id),
  compute_target_id    uuid NOT NULL,
  external_session_id  text NOT NULL,
  harness              text NOT NULL DEFAULT 'unknown',
  origin               text NOT NULL DEFAULT 'DESKTOP_SYNC',
  model                text,
  state                text,
  repository_full_name text,
  session_started_at   timestamptz NOT NULL,
  session_ended_at     timestamptz,
  input_tokens         bigint NOT NULL DEFAULT 0,
  output_tokens        bigint NOT NULL DEFAULT 0,
  cache_read_tokens    bigint NOT NULL DEFAULT 0,
  cache_write_tokens   bigint NOT NULL DEFAULT 0,
  estimated_cost       numeric(14, 6) NOT NULL DEFAULT 0,
  UNIQUE (compute_target_id, external_session_id)
);

CREATE TABLE session_transcript (
  id                       uuid PRIMARY KEY,
  organization_id          uuid NOT NULL,
  compute_target_id        uuid NOT NULL,
  external_session_id      text NOT NULL,
  session_detail_id        uuid REFERENCES session_detail(artifact_id),
  file_key                 text NOT NULL,
  upload_status            text NOT NULL DEFAULT 'pending',
  permanent_failure_reason text,
  last_observed_at         timestamptz NOT NULL,
  uploaded_at              timestamptz,
  UNIQUE (compute_target_id, external_session_id, file_key)
);

CREATE TABLE agent_session_events (
  id                uuid PRIMARY KEY,
  agent_session_id  uuid NOT NULL REFERENCES session_detail(artifact_id),
  external_event_id text NOT NULL,
  event_created_at  timestamptz NOT NULL
);

INSERT INTO artifacts (id, organization_id, project_id, name, type, status)
SELECT
  ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  '00000000-0000-4000-8000-0000000000aa'::uuid,
  '00000000-0000-4000-8000-0000000000bb'::uuid,
  'session-' || n,
  'SESSION',
  'INACTIVE'
FROM generate_series(1, 11) AS n;

INSERT INTO session_detail (
  artifact_id, compute_target_id, external_session_id, harness, model,
  state, repository_full_name, session_started_at, session_ended_at,
  input_tokens, estimated_cost
)
VALUES
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000d1', 'ext-1', 'claude', 'sonnet', 'inactive', 'acme/app', now() - interval '1 day',  now() - interval '1 day', 100, 5),
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000d1', 'ext-2', 'codex',  'gpt-5.5', 'inactive', 'acme/app', now() - interval '2 days', now() - interval '2 days', 8990000000, 5994.85),
  ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000d1', 'ext-3', 'claude', NULL, NULL, NULL, now() - interval '3 days', NULL, 0, 0),
  ('00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-0000000000d1', 'ext-4', 'opencode', 'sonnet', 'inactive', 'acme/web', now() - interval '4 days', NULL, 50, 3),
  ('00000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-0000000000d1', 'ext-5', 'claude', 'sonnet', 'inactive', 'acme/web', now() - interval '5 days', NULL, 50, 1),
  ('00000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-0000000000d1', 'ext-6', 'claude', 'sonnet', 'inactive', 'acme/web', now() - interval '6 days', NULL, 50, 2),
  ('00000000-0000-4000-8000-000000000007', '00000000-0000-4000-8000-0000000000d1', 'ext-7', 'claude', 'sonnet', 'inactive', 'acme/web', now() - interval '6 days', NULL, 50, 2),
  ('00000000-0000-4000-8000-000000000008', '00000000-0000-4000-8000-0000000000d1', 'ext-8', 'codex', 'gpt-5.5', 'inactive', 'acme/app', now() - interval '2 days', NULL, 70, 7),
  ('00000000-0000-4000-8000-000000000009', '00000000-0000-4000-8000-0000000000d1', 'ext-9', 'claude', 'opus', 'inactive', 'acme/api', now() - interval '20 days', NULL, 0, 0),
  ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-0000000000d1', 'ext-10', 'claude', 'opus', 'inactive', 'acme/api', now() - interval '100 days', NULL, 500, 10),
  ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-0000000000d2', 'ext-11', 'codex', 'gpt-5.5', 'inactive', 'acme/app', now() - interval '1 day', NULL, 400, 4);

UPDATE artifacts SET assignee_id = v.assignee_id
FROM (VALUES
  ('00000000-0000-4000-8000-000000000001'::uuid, '00000000-0000-4000-8000-0000000000c1'::uuid),
  ('00000000-0000-4000-8000-000000000002'::uuid, '00000000-0000-4000-8000-0000000000c1'::uuid),
  ('00000000-0000-4000-8000-000000000004'::uuid, '00000000-0000-4000-8000-0000000000c2'::uuid),
  ('00000000-0000-4000-8000-000000000005'::uuid, '00000000-0000-4000-8000-0000000000c2'::uuid),
  ('00000000-0000-4000-8000-000000000006'::uuid, '00000000-0000-4000-8000-0000000000c2'::uuid),
  ('00000000-0000-4000-8000-000000000007'::uuid, '00000000-0000-4000-8000-0000000000c2'::uuid),
  ('00000000-0000-4000-8000-000000000008'::uuid, '00000000-0000-4000-8000-0000000000c1'::uuid),
  ('00000000-0000-4000-8000-000000000009'::uuid, '00000000-0000-4000-8000-0000000000c1'::uuid),
  ('00000000-0000-4000-8000-000000000010'::uuid, '00000000-0000-4000-8000-0000000000c1'::uuid),
  ('00000000-0000-4000-8000-000000000011'::uuid, '00000000-0000-4000-8000-0000000000c1'::uuid)
) AS v(id, assignee_id)
WHERE artifacts.id = v.id;

INSERT INTO session_transcript (
  id, organization_id, compute_target_id, external_session_id, session_detail_id,
  file_key, upload_status, permanent_failure_reason, last_observed_at, uploaded_at
)
VALUES
  ('00000000-0000-4000-8000-0000000f0001', '00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-0000000000d1', 'ext-1', '00000000-0000-4000-8000-000000000001', 'main', 'uploaded', NULL, now() - interval '1 day', now() - interval '1 day'),
  ('00000000-0000-4000-8000-0000000f0002', '00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-0000000000d1', 'ext-2', '00000000-0000-4000-8000-000000000002', 'main', 'skipped', 'too_large', now() - interval '2 days', NULL),
  ('00000000-0000-4000-8000-0000000f0003', '00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-0000000000d1', 'ext-3', '00000000-0000-4000-8000-000000000003', 'main', 'skipped', 'source_gone', now() - interval '3 days', NULL),
  ('00000000-0000-4000-8000-0000000f0004', '00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-0000000000d1', 'ext-4', '00000000-0000-4000-8000-000000000004', 'main', 'skipped', 'materialized_source_unavailable', now() - interval '4 days', NULL),
  ('00000000-0000-4000-8000-0000000f0005', '00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-0000000000d1', 'ext-5', '00000000-0000-4000-8000-000000000005', 'main', 'skipped', NULL, now() - interval '5 days', NULL),
  ('00000000-0000-4000-8000-0000000f0006', '00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-0000000000d1', 'ext-6', '00000000-0000-4000-8000-000000000006', 'main', 'failed', NULL, now() - interval '6 days', NULL),
  ('00000000-0000-4000-8000-0000000f0007', '00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-0000000000d1', 'ext-7', '00000000-0000-4000-8000-000000000007', 'main', 'uploaded', NULL, now() - interval '1 hour', now() - interval '6 days'),
  ('00000000-0000-4000-8000-0000000f0008', '00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-0000000000d1', 'ext-8', '00000000-0000-4000-8000-000000000008', 'subagent:a', 'uploaded', NULL, now() - interval '2 days', now() - interval '2 days'),
  ('00000000-0000-4000-8000-0000000f0009', '00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-0000000000d1', 'ext-9', '00000000-0000-4000-8000-000000000009', 'main', 'skipped', 'retries_exhausted', now() - interval '20 days', NULL),
  ('00000000-0000-4000-8000-0000000f000a', '00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-0000000000d1', 'ext-9', '00000000-0000-4000-8000-000000000009', 'subagent:a', 'uploaded', NULL, now() - interval '20 days', now() - interval '20 days'),
  ('00000000-0000-4000-8000-0000000f000b', '00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-0000000000d1', 'ext-9', '00000000-0000-4000-8000-000000000009', 'subagent:b', 'uploaded', NULL, now() - interval '20 days', now() - interval '20 days'),
  ('00000000-0000-4000-8000-0000000f000c', '00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-0000000000d1', 'ext-10', '00000000-0000-4000-8000-000000000010', 'main', 'skipped', 'too_large', now() - interval '100 days', NULL),
  ('00000000-0000-4000-8000-0000000f000d', '00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-0000000000d2', 'ext-11', NULL, 'main', 'skipped', 'too_large', now() - interval '1 day', NULL);

INSERT INTO agent_session_events (id, agent_session_id, external_event_id, event_created_at)
SELECT
  ('00000000-0000-4000-8000-' || lpad((100000 + s.n * 1000 + i)::text, 12, '0'))::uuid,
  ('00000000-0000-4000-8000-' || lpad(s.n::text, 12, '0'))::uuid,
  'evt-' || s.n || '-' || i,
  now() - interval '1 day'
FROM (VALUES (1, 10), (2, 216), (4, 5), (6, 3), (8, 4), (10, 5)) AS s(n, cnt),
     LATERAL generate_series(1, s.cnt) AS i;
