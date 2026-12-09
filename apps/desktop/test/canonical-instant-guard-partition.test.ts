import assert from "node:assert/strict";
import { afterAll, test } from "vitest";
import { createBranchMetricEventEvidenceMethods } from "../src/main/database/branch-metric-event-provenance.js";
import {
  branchUsageEventWindowSql,
  CANONICAL_INSTANT_RE,
} from "../src/main/database/branch-usage-event-window-sql.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import {
  CANONICAL_UTC_TIMESTAMP_GLOB_SQL,
  storedUtcDaySql,
} from "../src/main/database/session-timestamp-form.js";
import { openTestPrisma } from "./prisma-test-utils.js";
import { captureEmittedStatements } from "./sql-capture-prisma.js";

const FIXTURES = [
  { id: "canonical", value: "2026-06-22T10:00:00.000Z", admitted: true },
  { id: "hour-24", value: "2026-06-22T24:00:00.000Z", admitted: false },
  { id: "impossible-date", value: "2026-02-30T10:00:00.000Z", admitted: false },
  {
    id: "offset-form",
    value: "2026-06-22T05:00:00.000-05:00",
    admitted: false,
  },
  { id: "missing-ms", value: "2026-06-22T10:00:00Z", admitted: false },
  { id: "date-only", value: "2026-06-22", admitted: false },
  { id: "unparseable", value: "not-a-timestamp", admitted: false },
  { id: "null", value: null, admitted: false },
] as const;

const WINDOW_START = "2099-01-01T00:00:00.000Z";
const WINDOW_END = "2099-01-02T00:00:00.000Z";

const ADMIT_SPAN_START =
  "SELECT DISTINCT session_id FROM admitted_activity_segments\n         )";
const ADMIT_SPAN_END =
  "AND (\n             (metric_bounds.start_iso IS NOT NULL";

const NO_ANCHOR_MATCH_RE =
  /expected exactly one emitted statement carrying both ADMIT anchors, got 0/;
const AMBIGUOUS_STATEMENT_RE = /got 2/;
const DUPLICATE_ANCHOR_RE = /must each match exactly once/;
const SPAN_NOT_AND_RE = /does not open with AND/;

const openStores: Array<() => Promise<void>> = [];
afterAll(async () => {
  await Promise.allSettled(openStores.map((close) => close()));
});

async function openStore(): Promise<DesktopPrisma> {
  const { prisma, close } = await openTestPrisma();
  openStores.push(close);
  return prisma;
}

function extractAdmitPredicate(statements: string[]): string {
  const matching = statements.filter(
    (sql) => sql.includes(ADMIT_SPAN_START) && sql.includes(ADMIT_SPAN_END)
  );
  if (matching.length !== 1) {
    throw new Error(
      `expected exactly one emitted statement carrying both ADMIT anchors, got ${matching.length}. ` +
        "The provenance query was reformatted — re-derive the anchors rather than loosening them."
    );
  }
  const sql = matching[0];
  const startCount = sql.split(ADMIT_SPAN_START).length - 1;
  const endCount = sql.split(ADMIT_SPAN_END).length - 1;
  if (startCount !== 1 || endCount !== 1) {
    throw new Error(
      `ADMIT anchors must each match exactly once (start=${startCount}, end=${endCount}).`
    );
  }
  const span = sql
    .slice(
      sql.indexOf(ADMIT_SPAN_START) + ADMIT_SPAN_START.length,
      sql.indexOf(ADMIT_SPAN_END)
    )
    .trim();
  if (!span.startsWith("AND ")) {
    throw new Error(`extracted ADMIT span does not open with AND: ${span}`);
  }
  return span.slice("AND ".length);
}

async function admitPredicate(): Promise<string> {
  const statements = await captureEmittedStatements((prisma) =>
    createBranchMetricEventEvidenceMethods(
      prisma
    ).readBranchMetricEventEvidence({
      bounds: { startIso: WINDOW_START, endIso: WINDOW_END },
      branchKeys: [{ repoFullName: "acme/web", branchName: "feature/x" }],
    })
  );
  return extractAdmitPredicate(statements);
}

function excludePredicate(params: unknown[]): string {
  const emitted = branchUsageEventWindowSql(
    { startIso: WINDOW_START, endIso: WINDOW_END },
    params
  );
  const trimmed = emitted.trim();
  if (!trimmed.startsWith("AND ")) {
    throw new Error(
      `expected branchUsageEventWindowSql to open with AND: ${trimmed}`
    );
  }
  return trimmed.slice("AND ".length);
}

function corpusParams(): unknown[] {
  return FIXTURES.flatMap((fixture) => [fixture.id, fixture.value]);
}

const CORPUS_VALUES = FIXTURES.map(
  (_, index) => `($${index * 2 + 1}, $${index * 2 + 2})`
).join(", ");

async function idsMatching(
  prisma: DesktopPrisma,
  predicate: string,
  params: unknown[]
): Promise<string[]> {
  const rows = await prisma.read((client) =>
    client.$queryRawUnsafe<{ id: string }[]>(
      `WITH te(id, created_at) AS (VALUES ${CORPUS_VALUES})
       SELECT id FROM te WHERE ${predicate}`,
      ...params
    )
  );
  return rows.map((row) => row.id).sort();
}

test("ISS-7579: both guard halves spell the canonical GLOB from the shared constant", async () => {
  const admit = await admitPredicate();
  const exclude = excludePredicate([]);
  const glob = CANONICAL_UTC_TIMESTAMP_GLOB_SQL;
  assert.equal(
    admit.split(glob).length - 1,
    1,
    "ADMIT must spell the shared canonical GLOB exactly once"
  );
  assert.equal(
    exclude.split(glob).length - 1,
    1,
    "EXCLUDE must spell the shared canonical GLOB exactly once"
  );
});

test("ISS-7579: ADMIT accepts exactly the canonical-comparable shapes", async () => {
  const prisma = await openStore();
  const admitted = await idsMatching(
    prisma,
    await admitPredicate(),
    corpusParams()
  );
  const expected = FIXTURES.filter((fixture) => fixture.admitted)
    .map((fixture) => fixture.id)
    .sort();
  assert.deepEqual(admitted, expected);
});

test("ISS-7579: ADMIT and EXCLUDE partition the same population", async () => {
  const prisma = await openStore();
  const excludeParams = corpusParams();
  const exclude = excludePredicate(excludeParams);
  const admitted = await idsMatching(
    prisma,
    await admitPredicate(),
    corpusParams()
  );
  const excluded = await idsMatching(prisma, exclude, excludeParams);

  const overlap = admitted.filter((id) => excluded.includes(id));
  assert.deepEqual(overlap, [], "no row may be both admitted and excluded");

  const union = [...admitted, ...excluded].sort();
  const everything = FIXTURES.map((fixture) => fixture.id).sort();
  assert.deepEqual(
    union,
    everything,
    "every row must land on exactly one side"
  );
});

test("ISS-7579: storedUtcDaySql buckets a date-shaped value and NULLs the rest", async () => {
  const prisma = await openStore();
  const rows = await prisma.read((client) =>
    client.$queryRawUnsafe<{ id: string; day: string | null }[]>(
      `WITH te(id, created_at) AS (VALUES ${CORPUS_VALUES})
       SELECT id, ${storedUtcDaySql("te.created_at")} AS day FROM te`,
      ...corpusParams()
    )
  );
  const byId = new Map(rows.map((row) => [row.id, row.day]));
  assert.equal(byId.get("canonical"), "2026-06-22");
  assert.equal(byId.get("hour-24"), "2026-06-22");
  assert.equal(byId.get("impossible-date"), "2026-02-30");
  assert.equal(byId.get("offset-form"), "2026-06-22");
  assert.equal(byId.get("missing-ms"), "2026-06-22");
  assert.equal(byId.get("date-only"), "2026-06-22");
  assert.equal(byId.get("unparseable"), null);
  assert.equal(byId.get("null"), null);
});

test("ISS-7579: every stored value ADMIT accepts also matches the JS bound regex", async () => {
  const prisma = await openStore();
  const admitted = await idsMatching(
    prisma,
    await admitPredicate(),
    corpusParams()
  );
  for (const id of admitted) {
    const fixture = FIXTURES.find((candidate) => candidate.id === id);
    assert.ok(fixture, `unknown admitted fixture ${id}`);
    assert.ok(
      fixture.value !== null && CANONICAL_INSTANT_RE.test(fixture.value),
      `ADMIT accepted ${id} but the bound regex rejects it — a bound of this shape would be pushed down against rows the JS filter keeps`
    );
  }
  assert.ok(
    CANONICAL_INSTANT_RE.test("2026-02-30T10:00:00.000Z"),
    "the bound regex is expected to be shape-only and accept an impossible date"
  );
  assert.ok(!admitted.includes("impossible-date"));
});

test("ISS-7579: the ADMIT extraction fails loudly rather than returning a partial span", () => {
  assert.throws(() => extractAdmitPredicate(["SELECT 1"]), NO_ANCHOR_MATCH_RE);
  const real = `${ADMIT_SPAN_START}\n           AND x\n           ${ADMIT_SPAN_END}`;
  assert.throws(
    () => extractAdmitPredicate([real, real]),
    AMBIGUOUS_STATEMENT_RE,
    "two statements carrying the anchors must be ambiguous, not first-wins"
  );
  assert.throws(
    () => extractAdmitPredicate([`${ADMIT_SPAN_START}${real}`]),
    DUPLICATE_ANCHOR_RE,
    "a duplicated anchor must fail rather than yield a truncated span"
  );
  assert.throws(
    () =>
      extractAdmitPredicate([
        `${ADMIT_SPAN_START}\n           x\n           ${ADMIT_SPAN_END}`,
      ]),
    SPAN_NOT_AND_RE
  );
});
