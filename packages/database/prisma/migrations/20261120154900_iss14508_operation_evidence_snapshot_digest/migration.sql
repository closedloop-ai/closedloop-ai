-- ISS-14508: the evidence snapshot an operation-evidence row was last written
-- for. The last page of a snapshot synced in pages retracts the rows no page
-- of it wrote. Rows written before this column read NULL.
ALTER TABLE "agent_session_operation_evidence" ADD COLUMN "snapshot_digest" TEXT;
