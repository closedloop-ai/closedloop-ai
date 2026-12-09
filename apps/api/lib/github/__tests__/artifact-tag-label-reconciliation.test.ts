import { ArtifactSubtype, LinkType } from "@repo/api/src/types/artifact";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const mocks = vi.hoisted(() => {
  // The real `log` reads DD_LOGS_JSON and binds `console.warn` once, when it
  // loads, so both are in place before the imports below. The failure-log
  // tests then read the JSON line a deployed runtime writes, serialized
  // through the real `jsonReplacer`.
  vi.stubEnv("DD_LOGS_JSON", "1");
  return {
    withDb: vi.fn(),
    syncPullRequestLabelsFromArtifactTags: vi.fn(),
    consoleWarn: vi.spyOn(console, "warn"),
  };
});

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/database")>();
  return {
    ...actual,
    withDb: mocks.withDb,
  };
});

vi.mock("@/lib/github/pull-request-label-sync", () => ({
  syncPullRequestLabelsFromArtifactTags:
    mocks.syncPullRequestLabelsFromArtifactTags,
}));

import { DB_FANOUT_MAX_CONCURRENCY } from "@/lib/db-fanout";
import {
  ArtifactLabelReconciliationStatus,
  reconcileLinkedPullRequestLabelsForArtifact,
  reconcileLinkedPullRequestLabelsForArtifacts,
} from "@/lib/github/artifact-tag-label-reconciliation";

const ORGANIZATION_ID = "org-1";
const ARTIFACT_ID = "artifact-1";
const PLAN_ID = "plan-1";

type LinkedSide = {
  projectId: string;
  targetLinks: {
    sourceId: string;
    source: {
      subtype: string | null;
      targetLinks: { sourceId: string }[];
    } | null;
  }[];
};

type Row = {
  id: string;
  number: number;
  artifact: LinkedSide | null;
  branchArtifact: LinkedSide | null;
  repository: {
    owner: string;
    name: string;
    installation: { installationId: string };
  } | null;
};

type LinkFilter = {
  linkType: string;
  OR: [{ sourceId: string }, { source: unknown }];
};

type FindManyArgs = {
  where: {
    OR: [
      { branchArtifact: { targetLinks: { some: LinkFilter } } },
      { artifact: { targetLinks: { some: LinkFilter } } },
    ];
  };
  take: number;
  cursor?: { id: string };
  skip?: number;
};

function producingLink(sourceId: string): LinkedSide {
  return {
    projectId: "project-1",
    targetLinks: [{ sourceId, source: null }],
  };
}

function makeRow(overrides: Partial<Row> = {}): Row {
  return {
    id: "pr-detail-1",
    number: 42,
    artifact: null,
    branchArtifact: producingLink(ARTIFACT_ID),
    repository: {
      owner: "acme",
      name: "widgets",
      installation: { installationId: "install-9" },
    },
    ...overrides,
  };
}

function makeRows(count: number, startIndex = 0): Row[] {
  return Array.from({ length: count }, (_unused, index) =>
    makeRow({
      id: `pr-detail-${startIndex + index}`,
      number: startIndex + index,
    })
  );
}

function installRowsByArtifact(byArtifact: Map<string, Row[]>) {
  const findMany = vi.fn((args: FindManyArgs) => {
    const artifactId =
      args.where.OR[0].branchArtifact.targetLinks.some.OR[0].sourceId;
    const rows = byArtifact.get(artifactId) ?? [];
    const cursorId = args.cursor?.id;
    const start = cursorId
      ? rows.findIndex((row) => row.id === cursorId) + 1
      : 0;
    return Promise.resolve(rows.slice(start, start + args.take));
  });
  mocks.withDb.mockImplementation((cb: (client: unknown) => unknown) =>
    Promise.resolve(cb({ pullRequestDetail: { findMany } }))
  );
  return findMany;
}

function installRows(rows: Row[]) {
  return installRowsByArtifact(new Map([[ARTIFACT_ID, rows]]));
}

function appliedSyncResult() {
  return {
    status: "applied",
    createdLabels: [],
    addedLabels: ["infra"],
    droppedLabels: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.consoleWarn.mockImplementation(() => undefined);
  mocks.syncPullRequestLabelsFromArtifactTags.mockResolvedValue(
    appliedSyncResult()
  );
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe("reconcileLinkedPullRequestLabelsForArtifact", () => {
  it("reconciles every pull request the artifact produces", async () => {
    installRows([
      makeRow(),
      makeRow({
        id: "pr-detail-2",
        number: 43,
        repository: {
          owner: "acme",
          name: "other",
          installation: { installationId: "install-7" },
        },
      }),
    ]);

    const outcome = await reconcileLinkedPullRequestLabelsForArtifact({
      organizationId: ORGANIZATION_ID,
      artifactId: ARTIFACT_ID,
    });

    expect(outcome.status).toBe(ArtifactLabelReconciliationStatus.Complete);
    expect(outcome.reconciledCount).toBe(2);
    expect(mocks.syncPullRequestLabelsFromArtifactTags).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      projectId: "project-1",
      artifactId: ARTIFACT_ID,
      installationId: "install-9",
      owner: "acme",
      repo: "widgets",
      pullNumber: 42,
    });
  });

  it("queries both the branch-owned and the legacy PR-owned link shape", async () => {
    const findMany = installRows([
      makeRow({ artifact: producingLink(ARTIFACT_ID), branchArtifact: null }),
    ]);

    await reconcileLinkedPullRequestLabelsForArtifact({
      organizationId: ORGANIZATION_ID,
      artifactId: ARTIFACT_ID,
    });

    const args = findMany.mock.calls[0][0];
    expect(args.where.OR[0].branchArtifact.targetLinks.some.OR[0]).toEqual({
      sourceId: ARTIFACT_ID,
    });
    expect(args.where.OR[1].artifact.targetLinks.some.linkType).toBe(
      LinkType.Produces
    );
    expect(mocks.syncPullRequestLabelsFromArtifactTags).toHaveBeenCalledWith(
      expect.objectContaining({ artifactId: ARTIFACT_ID })
    );
  });

  it("labels a plan-owned link from the issue that produces the plan", async () => {
    installRows([
      makeRow({
        branchArtifact: {
          projectId: "project-1",
          targetLinks: [
            {
              sourceId: PLAN_ID,
              source: {
                subtype: ArtifactSubtype.ImplementationPlan,
                targetLinks: [{ sourceId: ARTIFACT_ID }],
              },
            },
          ],
        },
      }),
    ]);

    await reconcileLinkedPullRequestLabelsForArtifact({
      organizationId: ORGANIZATION_ID,
      artifactId: ARTIFACT_ID,
    });

    expect(mocks.syncPullRequestLabelsFromArtifactTags).toHaveBeenCalledWith(
      expect.objectContaining({ artifactId: ARTIFACT_ID })
    );
  });

  it("pages through the full linked pull-request set", async () => {
    const findMany = installRows(makeRows(30));

    const outcome = await reconcileLinkedPullRequestLabelsForArtifact({
      organizationId: ORGANIZATION_ID,
      artifactId: ARTIFACT_ID,
    });

    expect(mocks.syncPullRequestLabelsFromArtifactTags).toHaveBeenCalledTimes(
      30
    );
    expect(findMany.mock.calls.length).toBeGreaterThan(1);
    expect(findMany.mock.calls[1][0].cursor).toBeDefined();
    expect(outcome.truncated).toBe(false);
    expect(outcome.status).toBe(ArtifactLabelReconciliationStatus.Complete);
  });

  // The ceiling is a resource bound, not a licence to lie: hitting it must be
  it("reports a truncated pass instead of silently succeeding", async () => {
    installRows(makeRows(105));

    const outcome = await reconcileLinkedPullRequestLabelsForArtifact({
      organizationId: ORGANIZATION_ID,
      artifactId: ARTIFACT_ID,
    });

    expect(outcome.truncated).toBe(true);
    expect(outcome.status).toBe(ArtifactLabelReconciliationStatus.Partial);
  });

  it("makes no GitHub call for an artifact with no linked pull request", async () => {
    installRows([]);

    await reconcileLinkedPullRequestLabelsForArtifact({
      organizationId: ORGANIZATION_ID,
      artifactId: ARTIFACT_ID,
    });

    expect(mocks.syncPullRequestLabelsFromArtifactTags).not.toHaveBeenCalled();
  });

  it("skips a row whose repository has no live installation", async () => {
    installRows([makeRow({ repository: null })]);

    await reconcileLinkedPullRequestLabelsForArtifact({
      organizationId: ORGANIZATION_ID,
      artifactId: ARTIFACT_ID,
    });

    expect(mocks.syncPullRequestLabelsFromArtifactTags).not.toHaveBeenCalled();
  });

  it("never throws when the pull-request read fails", async () => {
    mocks.withDb.mockRejectedValue(new Error("db down"));

    const outcome = await reconcileLinkedPullRequestLabelsForArtifact({
      organizationId: ORGANIZATION_ID,
      artifactId: ARTIFACT_ID,
    });

    expect(outcome.status).toBe(ArtifactLabelReconciliationStatus.Failed);
  });

  it("keeps reconciling the remaining pull requests after one fails", async () => {
    installRows(makeRows(3));
    mocks.syncPullRequestLabelsFromArtifactTags
      .mockRejectedValueOnce(new Error("github unavailable"))
      .mockResolvedValue(appliedSyncResult());

    const outcome = await reconcileLinkedPullRequestLabelsForArtifact({
      organizationId: ORGANIZATION_ID,
      artifactId: ARTIFACT_ID,
    });

    expect(mocks.syncPullRequestLabelsFromArtifactTags).toHaveBeenCalledTimes(
      3
    );
    expect(outcome.failedCount).toBe(1);
    expect(outcome.reconciledCount).toBe(2);
    expect(outcome.status).toBe(ArtifactLabelReconciliationStatus.Partial);
  });

  // ISS-12824: the pass detaches via `waitUntil`, so this line is the only
  // evidence of a failed PR-label sync. A `.message` string dropped the name
  // and the stack.
  it.each([
    {
      arm: "a failed pass",
      message: "[artifactTagLabels] Reconciliation after tag change failed",
      fail: (error: Error) => {
        mocks.withDb.mockRejectedValue(error);
      },
    },
    {
      arm: "a failed pull request",
      message: "[artifactTagLabels] Pull request did not reconcile",
      fail: (error: Error) => {
        installRows([makeRow()]);
        mocks.syncPullRequestLabelsFromArtifactTags.mockRejectedValue(error);
      },
    },
  ])(
    "logs $arm with the error's name, message and stack, redacted",
    async ({ message, fail }) => {
      const error = new TypeError(`${ERROR_TEXT} ${INSTALLATION_TOKEN}`);
      fail(error);

      await reconcileLinkedPullRequestLabelsForArtifact({
        organizationId: ORGANIZATION_ID,
        artifactId: ARTIFACT_ID,
      });

      const lines = warnLinesWithMessage(message);
      expect(lines).toHaveLength(1);
      // The stack's first line repeats the message, so the token sits in both
      // fields and a line carrying neither proves both were redacted.
      const stack = error.stack ?? "";
      expect(stack).toContain(INSTALLATION_TOKEN);
      expect(lines[0]).not.toContain(INSTALLATION_TOKEN);
      const frames = stack.slice(stack.indexOf("\n"));
      expect(frames.length).toBeGreaterThan(1);
      expect(WarnLine.parse(JSON.parse(lines[0])).error).toEqual({
        name: error.name,
        message: expect.stringContaining(ERROR_TEXT),
        stack: expect.stringContaining(frames),
      });
    }
  );
});

describe("reconcileLinkedPullRequestLabelsForArtifacts", () => {
  it("reconciles every artifact in the batch, not the first page of them", async () => {
    const artifactIds = Array.from(
      { length: 30 },
      (_unused, index) => `artifact-${index}`
    );
    installRowsByArtifact(
      new Map(
        artifactIds.map((id, index) => [
          id,
          [makeRow({ id: `pr-${index}`, number: index })],
        ])
      )
    );

    const outcome = await reconcileLinkedPullRequestLabelsForArtifacts({
      organizationId: ORGANIZATION_ID,
      artifactIds,
    });

    expect(mocks.syncPullRequestLabelsFromArtifactTags).toHaveBeenCalledTimes(
      30
    );
    expect(outcome.reconciledCount).toBe(30);
  });

  it("labels a pull request reachable from two batched artifacts once", async () => {
    const shared = makeRow({ id: "shared-pr", number: 7 });
    installRowsByArtifact(
      new Map([
        ["artifact-a", [shared]],
        ["artifact-b", [shared]],
      ])
    );

    const outcome = await reconcileLinkedPullRequestLabelsForArtifacts({
      organizationId: ORGANIZATION_ID,
      artifactIds: ["artifact-a", "artifact-b"],
    });

    expect(mocks.syncPullRequestLabelsFromArtifactTags).toHaveBeenCalledTimes(
      1
    );
    expect(outcome.reconciledCount).toBe(1);
  });

  it("holds every level of the batch inside one concurrency bound", async () => {
    const artifactIds = Array.from(
      { length: 5 },
      (_unused, index) => `artifact-${index}`
    );
    installRowsByArtifact(
      new Map(
        artifactIds.map((id, artifactIndex) => [
          id,
          makeRows(5, artifactIndex * 100),
        ])
      )
    );

    let inFlight = 0;
    let peakInFlight = 0;
    mocks.syncPullRequestLabelsFromArtifactTags.mockImplementation(async () => {
      inFlight++;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((resolve) => setImmediate(resolve));
      inFlight--;
      return appliedSyncResult();
    });

    await reconcileLinkedPullRequestLabelsForArtifacts({
      organizationId: ORGANIZATION_ID,
      artifactIds,
    });

    expect(mocks.syncPullRequestLabelsFromArtifactTags).toHaveBeenCalledTimes(
      25
    );
    expect(peakInFlight).toBeGreaterThan(1);
    expect(peakInFlight).toBeLessThanOrEqual(DB_FANOUT_MAX_CONCURRENCY);
  });
});

/** Secret-shaped, so only the value-based redaction rule can catch it. */
const INSTALLATION_TOKEN = `ghs_${"A".repeat(36)}`;
const ERROR_TEXT = "GitHub rejected installation token";

const WarnLine = z.object({ message: z.string(), error: z.unknown() });

function warnLinesWithMessage(message: string): string[] {
  return mocks.consoleWarn.mock.calls
    .map(([line]) => String(line))
    .filter((line) => WarnLine.parse(JSON.parse(line)).message === message);
}
