import assert from "node:assert/strict";
import { test } from "vitest";
import {
  makeCapture,
  upsertPlan,
  upsertPlans,
  upsertPlanVersion,
} from "../src/main/plans/plan-store.js";
import { recordDesktopWrites } from "./discarded-write-narrowing-utils.js";
import { makeRecordingQueue, openTestPrisma } from "./prisma-test-utils.js";
import {
  listPlanRows,
  readPlanWithVersions,
} from "./support/plan-store-readback.js";

function capture(overrides: {
  content: string;
  sessionId?: string | null;
  filePath?: string | null;
  harness?: string;
  confidence?: number;
}) {
  return makeCapture({
    harness: overrides.harness ?? "claude",
    source: "test",
    captureMethod: "extractor",
    sessionId: overrides.sessionId ?? null,
    content: overrides.content,
    filePath: overrides.filePath ?? null,
    confidence: overrides.confidence ?? 1.0,
  });
}

test("upsertPlan: new capture creates a plan with version 1 and mapped fields", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const r = await upsertPlan(
      prisma,
      capture({
        content: "# Title\n\nBody v1",
        sessionId: "s1",
        filePath: "/tmp/p1.md",
      })
    );
    assert.equal(r.created, true);
    assert.equal(r.deduped, false);
    assert.equal(r.version, 1);

    const plan = await readPlanWithVersions(prisma, r.planId);
    assert.equal(plan?.versions.length, 1);
    assert.equal(plan?.versions[0]?.contentMarkdown, "# Title\n\nBody v1");
    assert.equal(plan?.createdFromSessionId, "s1");
    assert.equal(plan?.captureMethod, "extractor");
    assert.equal(plan?.filePath, "/tmp/p1.md");
    assert.equal(plan?.status, "active");
    assert.equal(plan?.needsConfirmation, false);
  } finally {
    await close();
  }
});

test("upsertPlan: identical content_sha256 dedups (no new version)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const cap = capture({
      content: "same body",
      sessionId: "s1",
      filePath: "/tmp/p2.md",
    });
    const first = await upsertPlan(prisma, cap);
    const second = await upsertPlan(prisma, cap);

    assert.equal(second.deduped, true);
    assert.equal(second.created, false);
    assert.equal(second.versionId, null);
    assert.equal(second.version, 1);
    assert.equal(second.planId, first.planId);
    assert.equal(
      (await readPlanWithVersions(prisma, first.planId))?.versions.length,
      1
    );
  } finally {
    await close();
  }
});

test("upsertPlan: new content adds version 2 and backfills session via set-if-null COALESCE", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const r1 = await upsertPlan(
      prisma,
      capture({ content: "v1", sessionId: null, filePath: "/tmp/p3.md" })
    );
    assert.equal(r1.version, 1);
    assert.equal(
      (await readPlanWithVersions(prisma, r1.planId))?.createdFromSessionId,
      null
    );

    const r2 = await upsertPlan(
      prisma,
      capture({
        content: "v2 — different",
        sessionId: "s9",
        filePath: "/tmp/p3.md",
      })
    );
    assert.equal(r2.planId, r1.planId);
    assert.equal(r2.created, false);
    assert.equal(r2.deduped, false);
    assert.equal(r2.version, 2);

    const plan = await readPlanWithVersions(prisma, r1.planId);
    assert.equal(plan?.versions.length, 2);
    assert.equal(plan?.versions[1]?.contentMarkdown, "v2 — different");
    assert.equal(plan?.createdFromSessionId, "s9");
  } finally {
    await close();
  }
});

test("upsertPlan: null harness dedups via IS NOT DISTINCT FROM (not = NULL)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const cap = capture({
      content: "no-file body",
      sessionId: "s1",
      harness: "",
    });
    const r1 = await upsertPlan(prisma, cap);
    const r2 = await upsertPlan(prisma, cap);

    assert.equal(r2.deduped, true);
    assert.equal(r2.planId, r1.planId);
    assert.deepEqual(
      (await listPlanRows(prisma)).map((p) => p.id),
      [r1.planId]
    );
  } finally {
    await close();
  }
});

test("upsertPlanVersion: dedups identical content, increments version on new", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const created = await upsertPlan(
      prisma,
      capture({ content: "orig", sessionId: "s1", filePath: "/tmp/pv.md" })
    );

    const dedup = await upsertPlanVersion(prisma, {
      plan_id: created.planId,
      content_markdown: "orig",
    });
    assert.equal(dedup.deduped, true);
    assert.equal(dedup.versionNumber, 1);

    const next = await upsertPlanVersion(prisma, {
      plan_id: created.planId,
      content_markdown: "new content",
    });
    assert.equal(next.deduped, false);
    assert.equal(next.versionNumber, 2);

    const versions = (await readPlanWithVersions(prisma, created.planId))
      ?.versions;
    assert.equal(versions?.length, 2);
    assert.equal(versions?.[1]?.contentMarkdown, "new content");
  } finally {
    await close();
  }
});

test("upsertPlans: batches multiple captures into one write-queue entry, one result per capture", async () => {
  const queue = makeRecordingQueue();
  const { prisma, close } = await openTestPrisma(queue);
  try {
    const runsBefore = queue.runs;
    const results = await upsertPlans(prisma, [
      capture({ content: "batch a", sessionId: "s1", filePath: "/tmp/ba.md" }),
      capture({ content: "batch b", sessionId: "s2", filePath: "/tmp/bb.md" }),
      capture({ content: "batch c", sessionId: "s3", filePath: "/tmp/bc.md" }),
    ]);
    assert.equal(results.length, 3);
    assert.ok(results.every((r) => r.created && r.version === 1));

    assert.equal(queue.runs - runsBefore, 1);

    const plans = await listPlanRows(prisma);
    assert.deepEqual(plans.map((p) => p.filePath).sort(), [
      "/tmp/ba.md",
      "/tmp/bb.md",
      "/tmp/bc.md",
    ]);
  } finally {
    await close();
  }
});

test("upsertPlans: dedups a repeated capture within the same batch", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const cap = capture({
      content: "same batch body",
      sessionId: "s1",
      filePath: "/tmp/dup.md",
    });
    const [first, second] = await upsertPlans(prisma, [cap, cap]);
    assert.equal(first?.created, true);
    assert.equal(first?.deduped, false);
    assert.equal(second?.deduped, true);
    assert.equal(second?.planId, first?.planId);
    assert.equal(
      (await readPlanWithVersions(prisma, first!.planId))?.versions.length,
      1
    );
  } finally {
    await close();
  }
});

test("upsertPlans: empty batch is a no-op", async () => {
  const queue = makeRecordingQueue();
  const { prisma, close } = await openTestPrisma(queue);
  try {
    const runsBefore = queue.runs;
    assert.deepEqual(await upsertPlans(prisma, []), []);
    assert.deepEqual(await listPlanRows(prisma), []);
    assert.equal(queue.runs, runsBefore);
  } finally {
    await close();
  }
});

for (const filePath of ["/tmp/narrow.md", undefined]) {
  test(`upsertPlan: the existing-plan lookup selects only id (filePath=${filePath ?? "none"})`, async () => {
    const { prisma, close } = await openTestPrisma();
    try {
      const recorded = recordDesktopWrites(prisma);
      const cap = capture({
        content: "narrowing body",
        sessionId: "s-narrow",
        ...(filePath === undefined ? {} : { filePath }),
      });
      const first = await upsertPlan(recorded.prisma, cap);
      recorded.reset();
      const second = await upsertPlan(recorded.prisma, cap);

      assert.equal(second.deduped, true);
      assert.equal(second.planId, first.planId);

      const planLookups = recorded.rawQueries.filter((q) =>
        q.includes("FROM plans")
      );
      assert.equal(
        planLookups.length,
        1,
        `expected one plans lookup, saw ${planLookups.length}`
      );
      assert.ok(
        !planLookups[0].includes("SELECT *"),
        "the existing-plan lookup must not hydrate every column"
      );
      assert.ok(
        planLookups[0].includes("SELECT id FROM plans"),
        `expected a primary-key projection, got: ${planLookups[0]}`
      );
    } finally {
      await close();
    }
  });
}
