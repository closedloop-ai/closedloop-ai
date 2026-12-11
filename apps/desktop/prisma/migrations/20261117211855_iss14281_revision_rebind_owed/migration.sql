-- ISS-14281: the durable re-bind obligation a newly recorded revision leaves.
--
-- A revision new to `agent_component_versions` can move the stored
-- transcript-snapshot invocations of its component between bound and
-- unversioned. The row is written in the same transaction as the revision, and
-- deleted only after every session of the family has been re-bound, so a crash
-- or failure between the two leaves the obligation behind for the next drain
-- (after a scan, after an import, at boot) instead of losing it.
--
-- One row per component identity. `generation` is bumped when a revision of
-- the same family is recorded again while a drain is in flight; the drain
-- deletes only the generation it read, so that later revision is not lost.
CREATE TABLE IF NOT EXISTS "component_revision_rebind_owed" (
    "component_kind" TEXT NOT NULL,
    "component_key" TEXT NOT NULL,
    "generation" INTEGER NOT NULL DEFAULT 0,
    "recorded_at" TEXT NOT NULL,

    PRIMARY KEY ("component_kind", "component_key")
);
