import assert from "node:assert/strict";
import { test } from "vitest";
import { isCanonicalUtcTimestamp } from "../src/main/database/session-timestamp-form.js";
import { persistNormalizedPullRequests } from "../src/main/database/write-core-pull-requests.js";
import { makeSession } from "./normalized-session-test-utils.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const REPO = "closedloop-ai/closedloop-ai";
const PR_URL = `https://github.com/${REPO}/pull/5427`;
const NOW = "2026-08-07T00:00:00.000Z";
const OFFSET_STARTED_AT = "2026-08-06T10:00:00-05:00";
const OFFSET_STARTED_AT_AS_UTC = "2026-08-06T15:00:00.000Z";

test("ISS-5427: an offset-form session start is canonicalized on every observed_at the PR writer touches", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await store.query(
      `INSERT INTO sessions (id, status, started_at, updated_at, harness, billing_mode)
       VALUES ($1, 'completed', $2, $2, 'claude', 'metered_api')`,
      ["s-5427", NOW]
    );
    const session = makeSession({
      sessionId: "s-5427",
      startedAt: OFFSET_STARTED_AT,
      endedAt: null,
      artifacts: {
        repo: REPO,
        prs: [{ number: "5427", url: PR_URL }],
        issues: [],
      },
    });

    const captured = await prisma.write((client) =>
      client.$transaction((tx) =>
        persistNormalizedPullRequests(
          tx,
          session,
          "claude",
          NOW,
          new Map(),
          new Map()
        )
      )
    );
    assert.equal(captured, 1, "the fixture must actually persist a PR");

    const links = await prisma.client.$queryRawUnsafe<
      { observed_at: string }[]
    >(
      "SELECT observed_at FROM session_artifact_links WHERE session_id = $1",
      "s-5427"
    );
    assert.equal(links.length, 1);
    assert.equal(links[0].observed_at, OFFSET_STARTED_AT_AS_UTC);
    assert.ok(isCanonicalUtcTimestamp(links[0].observed_at));

    const artifacts = await prisma.client.$queryRawUnsafe<
      { observed_at: string | null }[]
    >("SELECT observed_at FROM artifacts WHERE kind = 'pull_request'");
    assert.equal(artifacts[0].observed_at, OFFSET_STARTED_AT_AS_UTC);

    const prs = await prisma.client.$queryRawUnsafe<
      { observed_at: string | null }[]
    >("SELECT observed_at FROM pull_requests");
    assert.equal(prs[0].observed_at, OFFSET_STARTED_AT_AS_UTC);
  } finally {
    await close();
  }
});

test("ISS-5427: a legacy offset-form stored observed_at is canonicalized when it wins the merge", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await store.query(
      `INSERT INTO sessions (id, status, started_at, updated_at, harness, billing_mode)
       VALUES ($1, 'completed', $2, $2, 'claude', 'metered_api')`,
      ["s-5427", NOW]
    );
    const session = makeSession({
      sessionId: "s-5427",
      startedAt: "2026-08-06T09:00:00.000Z",
      endedAt: null,
      artifacts: {
        repo: REPO,
        prs: [{ number: "5427", url: PR_URL }],
        issues: [],
      },
    });
    const persist = () =>
      prisma.write((client) =>
        client.$transaction((tx) =>
          persistNormalizedPullRequests(
            tx,
            session,
            "claude",
            NOW,
            new Map(),
            new Map()
          )
        )
      );

    await persist();
    await store.query("UPDATE pull_requests SET observed_at = $1", [
      OFFSET_STARTED_AT,
    ]);

    await persist();

    const prs = await prisma.client.$queryRawUnsafe<{ observed_at: string }[]>(
      "SELECT observed_at FROM pull_requests"
    );
    assert.equal(prs[0].observed_at, OFFSET_STARTED_AT_AS_UTC);
    assert.ok(isCanonicalUtcTimestamp(prs[0].observed_at));
  } finally {
    await close();
  }
});
