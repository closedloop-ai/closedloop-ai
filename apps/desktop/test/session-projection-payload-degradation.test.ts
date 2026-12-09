import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { HarnessImportMode } from "@repo/lib/harness/types";
import { describe, test } from "vitest";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import {
  HistoricalParseWorkerResponseType,
  historicalParseWorkerResponseSchema,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { openTestDb } from "./agent-db-test-utils.js";
import {
  type RebuildTestDb,
  readSessionEventIds,
  readSessionProjectionMarkers,
  rebuildSessionFrom,
  type SessionProjectionMarkerRow,
  setSessionDataRevision,
} from "./data-revision-rebuild-test-utils.js";
import { parsedSessions } from "./historical-parse-worker-response-support.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";

type Db = RebuildTestDb;

const SID = "iss9286-degradation";
const OLDER_REVISION = 1;
const GOOD_NAME = "Standing projection";
const REPLACEMENT_NAME = "Replacement projection";
const GOOD_CWD = "/workspace/standing";
const UNMODELLED_FUTURE_KEY = "futureOptionalFacet";

const REPO = "owner/repo";
const LEGACY_PR_NUMBER = 41;
const ENRICHED_PR_NUMBER = 42;
const LEGACY_PR_CREATED_AT = "2025-11-02T08:15:00.000Z";
const ENRICHED_PR_CREATED_AT = "2025-11-03T08:15:00.000Z";
const ENRICHED_CLOSED_AT = "2026-06-06T00:00:01.000Z";
const ENRICHED_OPENED_AT = "2026-06-05T00:00:00.000Z";
const SESSION_ENDED_AT = "2026-06-07T11:00:00.000Z";
const LEGACY_PR_OBSERVED_AT = "2026-08-01T00:00:00.000Z";
const ENRICHED_STORED_OBSERVED_AT = "2026-01-05T00:00:00.000Z";

type SessionMarkerRow = SessionProjectionMarkerRow;

type PullRequestRow = {
  prNumber: number;
  closedAt: string | null;
  openedAt: string | null;
  createdAt: string | null;
  observedAt: string | null;
};

function standingSession(): NormalizedSession {
  return makePopulatedSession({
    sessionId: SID,
    name: GOOD_NAME,
    cwd: GOOD_CWD,
    toolUses: [
      {
        id: "toolu_standing",
        name: "Read",
        timestamp: "2026-06-07T10:00:35.000Z",
      },
    ],
  });
}

function replacementSession(): NormalizedSession {
  return makePopulatedSession({
    sessionId: SID,
    name: REPLACEMENT_NAME,
    cwd: GOOD_CWD,
    toolUses: [
      {
        id: "toolu_standing",
        name: "Read",
        timestamp: "2026-06-07T10:00:35.000Z",
      },
      {
        id: "toolu_added",
        name: "Bash",
        timestamp: "2026-06-07T10:00:45.000Z",
      },
    ],
  });
}

describe("ISS-9286 unknown fields and older stored rows through the rebuild", () => {
  test("a candidate carrying a field the strict boundary omits is refused, not promoted over the standing projection", async () => {
    const candidate: NormalizedSession = Object.assign(replacementSession(), {
      importMode: HarnessImportMode.LiveWatcher,
    });
    const after = await runRefusalScenario(candidate);

    assert.ok(
      after.eventsBefore.length > 0,
      "precondition: the standing projection has derived events to lose"
    );
    assert.equal(
      after.result.rebuilt,
      0,
      "a refused candidate is never promoted"
    );
    assert.equal(
      after.result.errors,
      1,
      "and is reported as a retryable failure rather than swallowed"
    );
    assert.equal(
      after.markers?.name,
      GOOD_NAME,
      "the standing projection must still be readable"
    );
    assert.equal(after.markers?.cwd, GOOD_CWD);
    assert.deepEqual(
      after.events,
      after.eventsBefore,
      "no derived row may be torn down for a candidate that was refused"
    );
    assert.equal(
      after.markers?.data_revision,
      OLDER_REVISION,
      "the older revision stays as the durable retry marker"
    );
    assert.equal(
      after.markers?.projection_candidate_revision,
      null,
      "an abandoned attempt releases its in-flight marker"
    );
  });

  test("a candidate carrying a wholly unmodelled future key is refused on the same terms", async () => {
    const candidate: NormalizedSession = Object.assign(replacementSession(), {
      [UNMODELLED_FUTURE_KEY]: { enabled: true },
    });
    const after = await runRefusalScenario(candidate);

    assert.ok(
      after.eventsBefore.length > 0,
      "precondition: the standing projection has derived events to lose"
    );
    assert.equal(after.result.rebuilt, 0);
    assert.equal(after.result.errors, 1);
    assert.equal(
      after.markers?.name,
      GOOD_NAME,
      "an unrecognized key costs the candidate, never the standing projection"
    );
    assert.deepEqual(after.events, after.eventsBefore);
    assert.equal(after.markers?.data_revision, OLDER_REVISION);
    assert.equal(after.markers?.projection_candidate_revision, null);
  });

  test("the identical candidate without the unmodelled key is promoted and replaces the projection", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss9286-promote-"));
    const db = await openTestDb(dir);
    try {
      await seedStanding(db);
      const eventsBefore = await readEventIds(db);
      const result = await rebuildWith(db, replacementSession());

      assert.equal(result.rebuilt, 1, "a well-formed candidate is promoted");
      assert.equal(result.errors, 0);
      const markers = await readMarkers(db);
      assert.equal(
        markers?.name,
        REPLACEMENT_NAME,
        "the same target the refusals held at the standing value does move here"
      );
      assert.equal(markers?.data_revision, effectiveDataRevision());
      assert.notDeepEqual(
        await readEventIds(db),
        eventsBefore,
        "and the derived rows the refusals preserved are genuinely re-derived here"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an older stored PR row missing the later-added lifecycle columns is preserved absent, never fabricated", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss9286-legacy-row-"));
    const db = await openTestDb(dir);
    try {
      const session = sessionWithPullRequests();
      await db.importer.importSession(session, "claude");
      await seedLegacyShapePullRequest(db);
      await seedEnrichedPullRequest(db);

      assert.deepEqual(
        await readPullRequests(db),
        [
          {
            prNumber: LEGACY_PR_NUMBER,
            closedAt: null,
            openedAt: null,
            createdAt: LEGACY_PR_CREATED_AT,
          },
          {
            prNumber: ENRICHED_PR_NUMBER,
            closedAt: ENRICHED_CLOSED_AT,
            openedAt: ENRICHED_OPENED_AT,
            createdAt: ENRICHED_PR_CREATED_AT,
          },
        ],
        "precondition: one row in the older shape, one in the current shape"
      );

      await markStale(db);
      const result = await rebuildWith(db, session);
      assert.equal(result.rebuilt, 1, "precondition: the session was rebuilt");
      assert.equal(result.errors, 0);

      const rows = await readPullRequestRows(db);
      assert.equal(
        rows.length,
        2,
        "both rows survive the teardown — an older shape is not an erasure"
      );

      const legacy = rows.find((row) => row.prNumber === LEGACY_PR_NUMBER);
      assert.equal(
        legacy?.closedAt,
        null,
        "an absent lifecycle instant stays absent — the rebuild must not invent one"
      );
      assert.equal(legacy?.openedAt, null);
      assert.equal(
        legacy?.createdAt,
        LEGACY_PR_CREATED_AT,
        "first-observation provenance rides the seed rather than resetting to the import clock"
      );
      assert.equal(
        legacy?.observedAt,
        LEGACY_PR_OBSERVED_AT,
        "a stored observation LATER than the session end outlives the import's own"
      );

      const enriched = rows.find((row) => row.prNumber === ENRICHED_PR_NUMBER);
      assert.equal(enriched?.closedAt, ENRICHED_CLOSED_AT);
      assert.equal(enriched?.openedAt, ENRICHED_OPENED_AT);
      assert.equal(enriched?.createdAt, ENRICHED_PR_CREATED_AT);
      assert.equal(
        enriched?.observedAt,
        SESSION_ENDED_AT,
        "a stored observation EARLIER than the session end loses to the import's"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a session round-tripped through the strict worker boundary rebuilds to the same projection", async () => {
    const wire = JSON.parse(
      JSON.stringify({
        type: HistoricalParseWorkerResponseType.Parsed,
        requestId: "iss9286-round-trip",
        sessions: [replacementSession()],
      })
    );
    const parsed = historicalParseWorkerResponseSchema.safeParse(wire);
    assert.equal(
      parsed.success,
      true,
      "the clean payload crosses the boundary — the sibling for the rejection below"
    );
    const [crossed] = parsedSessions(parsed);
    assert.ok(crossed, "the boundary returned a session");

    const dir = await mkdtemp(path.join(os.tmpdir(), "iss9286-round-trip-"));
    const db = await openTestDb(dir);
    try {
      await seedStanding(db);
      const result = await rebuildWith(db, crossed);
      assert.equal(result.rebuilt, 1);
      assert.equal(result.errors, 0);

      const markers = await readMarkers(db);
      assert.equal(markers?.name, REPLACEMENT_NAME);
      assert.equal(markers?.cwd, GOOD_CWD);
      assert.equal(markers?.data_revision, effectiveDataRevision());
      assert.deepEqual(
        await readEventToolNames(db),
        ["Bash", "Read"],
        "both tool uses survived the wire, the schema, and the re-import"
      );
      assert.deepEqual(
        await readSessionTimestamps(db),
        {
          startedAt: "2026-06-07T10:00:00.000Z",
          endedAt: "2026-06-07T11:00:00.000Z",
          model: "claude-sonnet-4-5",
        },
        "the scalar spine round-trips byte-identically"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the same wire payload carrying an unmodelled session key is refused by the boundary itself", () => {
    const wire = JSON.parse(
      JSON.stringify({
        type: HistoricalParseWorkerResponseType.Parsed,
        requestId: "iss9286-round-trip",
        sessions: [
          Object.assign(replacementSession(), {
            [UNMODELLED_FUTURE_KEY]: { enabled: true },
          }),
        ],
      })
    );
    const parsed = historicalParseWorkerResponseSchema.safeParse(wire);

    assert.equal(
      parsed.success,
      false,
      "an unrecognized session key rejects the whole response, so nothing reaches the importer"
    );
    assert.ok(
      !parsed.success &&
        JSON.stringify(parsed.error.issues).includes(UNMODELLED_FUTURE_KEY),
      "and the diagnostic names the offending key rather than failing anonymously"
    );
  });
});

async function seedStanding(db: Db): Promise<void> {
  await db.importer.importSession(standingSession(), "claude");
  await markStale(db);
}

async function runRefusalScenario(candidate: NormalizedSession) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss9286-refusal-"));
  const db = await openTestDb(dir);
  try {
    await db.importer.importSession(standingSession(), "claude");
    const eventsBefore = await readEventIds(db);
    await markStale(db);

    const result = await rebuildWith(db, candidate);
    return {
      result,
      eventsBefore,
      events: await readEventIds(db),
      markers: await readMarkers(db),
    };
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

function rebuildWith(db: Db, candidate: NormalizedSession) {
  return rebuildSessionFrom(db, SID, candidate);
}

function sessionWithPullRequests(): NormalizedSession {
  return makePopulatedSession({
    sessionId: SID,
    name: GOOD_NAME,
    cwd: GOOD_CWD,
    artifacts: {
      prs: [LEGACY_PR_NUMBER, ENRICHED_PR_NUMBER].map((number) => ({
        number: String(number),
        repo: REPO,
        url: `https://github.com/${REPO}/pull/${number}`,
      })),
      issues: [],
      repo: REPO,
    },
  });
}

async function seedLegacyShapePullRequest(db: Db): Promise<void> {
  await db.run(
    `UPDATE pull_requests
        SET closed_at = NULL, opened_at = NULL,
            created_at = $1, observed_at = $2
      WHERE repo_full_name = $3 AND pr_number = $4`,
    LEGACY_PR_CREATED_AT,
    LEGACY_PR_OBSERVED_AT,
    REPO,
    LEGACY_PR_NUMBER
  );
}

async function seedEnrichedPullRequest(db: Db): Promise<void> {
  await db.run(
    `UPDATE pull_requests
        SET closed_at = $1, opened_at = $2,
            created_at = $3, observed_at = $4
      WHERE repo_full_name = $5 AND pr_number = $6`,
    ENRICHED_CLOSED_AT,
    ENRICHED_OPENED_AT,
    ENRICHED_PR_CREATED_AT,
    ENRICHED_STORED_OBSERVED_AT,
    REPO,
    ENRICHED_PR_NUMBER
  );
}

function markStale(db: Db): Promise<void> {
  return setSessionDataRevision(db, SID, OLDER_REVISION);
}

function readMarkers(db: Db): Promise<SessionMarkerRow | undefined> {
  return readSessionProjectionMarkers(db, SID);
}

function readEventIds(db: Db): Promise<string[]> {
  return readSessionEventIds(db, SID);
}

async function readEventToolNames(db: Db): Promise<string[]> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    Array<{ tool_name: string | null }>
  >(
    `SELECT tool_name FROM events
      WHERE session_id = $1 AND tool_name IS NOT NULL
      ORDER BY tool_name`,
    SID
  );
  return rows.map((row) => row.tool_name ?? "");
}

async function readSessionTimestamps(db: Db) {
  const rows = await db.prisma.client.$queryRawUnsafe<
    Array<{
      started_at: string | null;
      ended_at: string | null;
      model: string | null;
    }>
  >("SELECT started_at, ended_at, model FROM sessions WHERE id = $1", SID);
  return {
    startedAt: rows[0]?.started_at,
    endedAt: rows[0]?.ended_at,
    model: rows[0]?.model,
  };
}

async function readPullRequestRows(db: Db): Promise<PullRequestRow[]> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    Array<{
      pr_number: number | bigint;
      closed_at: string | null;
      opened_at: string | null;
      created_at: string | null;
      observed_at: string | null;
    }>
  >(
    `SELECT pr_number, closed_at, opened_at, created_at, observed_at
       FROM pull_requests WHERE session_id = $1 ORDER BY pr_number`,
    SID
  );
  return rows.map((row) => ({
    prNumber: Number(row.pr_number),
    closedAt: row.closed_at,
    openedAt: row.opened_at,
    createdAt: row.created_at,
    observedAt: row.observed_at,
  }));
}

async function readPullRequests(db: Db) {
  const rows = await readPullRequestRows(db);
  return rows.map(({ observedAt: _omitted, ...rest }) => rest);
}
