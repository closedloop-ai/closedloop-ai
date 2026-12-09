import assert from "node:assert/strict";
import { ArtifactRefRelation } from "@repo/api/src/types/session-artifact-link";
import { test } from "vitest";
import {
  eventWindowSqlBounds,
  filterEventRowsByEventWindow,
} from "../src/main/branch/shared-branches-window.js";
import { readBranchUsageEventRows } from "../src/main/database/branch-reads.js";
import { seeder, withAcDb } from "./branch-reads-ac-test-helpers.js";

test("ISS-4941: readBranchUsageEventRows bounds the scan by created_at, keeping unusable timestamps", async () => {
  await withAcDb(async (db) => {
    const s = seeder(db);
    const x = await s.branch({ branch: "feature/x" });
    await s.session("s1");
    await s.link({
      session: "s1",
      artifactId: x,
      method: "git_push",
      relation: ArtifactRefRelation.Created,
    });
    const insertEvent = (createdAt: string) =>
      db.run(
        `INSERT INTO token_events
           (session_id, model, created_at, input_tokens, output_tokens,
            cache_read_tokens, cache_write_tokens, cost_usd_estimated)
         VALUES ('s1', 'm1', $1, 1, 1, 0, 0, 0.1)`,
        createdAt
      );
    await insertEvent("2026-06-01T10:00:00.000Z");
    await insertEvent("2026-06-20T10:00:00.000Z");
    await insertEvent("2026-07-30T10:00:00.000Z");
    await insertEvent("not-a-timestamp");
    await insertEvent("2026-02-30T10:00:00.000Z");
    await insertEvent("2026-06-21T01:00:00.000+02:00");

    const allEvents = await readBranchUsageEventRows(db.prisma);
    assert.equal(allEvents.length, 6);

    const windowed = await readBranchUsageEventRows(db.prisma, {
      startIso: "2026-06-10T00:00:00.000Z",
      endIso: "2026-06-30T00:00:00.000Z",
    });
    assert.deepEqual(windowed.map((row) => row.createdAt).sort(), [
      "2026-02-30T10:00:00.000Z",
      "2026-06-20T10:00:00.000Z",
      "2026-06-21T01:00:00.000+02:00",
      "not-a-timestamp",
    ]);

    const request = {
      startDate: "2026-06-10T00:00:00.000Z",
      endDate: "2026-06-30T00:00:00.000Z",
    };
    assert.deepEqual(
      filterEventRowsByEventWindow(windowed, request)
        .map((row) => row.createdAt)
        .sort(),
      filterEventRowsByEventWindow(allEvents, request)
        .map((row) => row.createdAt)
        .sort()
    );

    const fromOnly = await readBranchUsageEventRows(db.prisma, {
      startIso: "2026-06-10T00:00:00.000Z",
    });
    assert.equal(
      fromOnly.filter((row) => row.createdAt === "2026-06-01T10:00:00.000Z")
        .length,
      0
    );
    assert.equal(
      fromOnly.filter((row) => row.createdAt === "2026-07-30T10:00:00.000Z")
        .length,
      1
    );
  });
});

test("ISS-4941: a bound or a row outside the fixed-width ISO shape fails open", async () => {
  await withAcDb(async (db) => {
    const s = seeder(db);
    const x = await s.branch({ branch: "feature/x" });
    await s.session("s1");
    await s.link({
      session: "s1",
      artifactId: x,
      method: "git_push",
      relation: ArtifactRefRelation.Created,
    });
    const insertEvent = (createdAt: string) =>
      db.run(
        `INSERT INTO token_events
           (session_id, model, created_at, input_tokens, output_tokens,
            cache_read_tokens, cache_write_tokens, cost_usd_estimated)
         VALUES ('s1', 'm1', $1, 1, 1, 0, 0, 0.1)`,
        createdAt
      );
    await insertEvent("2026-06-20T10:00:00.000Z");
    await insertEvent("2026-06-20T24:00:00.000Z");

    const shapeGuarded = await readBranchUsageEventRows(db.prisma, {
      startIso: "2026-06-21T00:00:00.000Z",
      endIso: "2026-06-22T00:00:00.000Z",
    });
    assert.deepEqual(
      shapeGuarded.map((row) => row.createdAt),
      ["2026-06-20T24:00:00.000Z"]
    );
    assert.equal(
      filterEventRowsByEventWindow(shapeGuarded, {
        startDate: "2026-06-21T00:00:00.000Z",
        endDate: "2026-06-22T00:00:00.000Z",
      }).length,
      1
    );

    const bounds = eventWindowSqlBounds({
      startDate: "2026-06-01T00:00:00.000Z",
      endDate: "+010000-01-01T00:00:00.000Z",
    });
    assert.equal(bounds?.endIso, "+010000-01-01T00:00:00.000Z");
    const farFuture = await readBranchUsageEventRows(db.prisma, bounds);
    assert.deepEqual(farFuture.map((row) => row.createdAt).sort(), [
      "2026-06-20T10:00:00.000Z",
      "2026-06-20T24:00:00.000Z",
    ]);
  });
});

test("ISS-4941: the bounded read still carries the in-window malformed-token coverage signal", async () => {
  await withAcDb(async (db) => {
    const s = seeder(db);
    const x = await s.branch({ branch: "feature/x" });
    await s.session("s1");
    await s.link({
      session: "s1",
      artifactId: x,
      method: "git_push",
      relation: ArtifactRefRelation.Created,
    });
    await db.run(
      `INSERT INTO token_events
         (session_id, model, created_at, input_tokens, output_tokens,
          cache_read_tokens, cache_write_tokens, cost_usd_estimated)
       VALUES ('s1', 'm1', '2026-06-20T10:00:00.000Z', -5, 1, 0, 0, 0.1)`
    );

    const windowed = await readBranchUsageEventRows(db.prisma, {
      startIso: "2026-06-10T00:00:00.000Z",
      endIso: "2026-06-30T00:00:00.000Z",
    });
    assert.equal(windowed.length, 1);
    assert.equal(windowed[0]?.inputTokens, 0);
    assert.equal(windowed[0]?.tokenCountsInvalid, true);
  });
});
