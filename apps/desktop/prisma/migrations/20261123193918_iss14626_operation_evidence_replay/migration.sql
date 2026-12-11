-- A source's outbox has been seeded for this owner since the last unpaged peer.
ALTER TABLE sync_state ADD COLUMN operation_evidence_replay_owner TEXT;
