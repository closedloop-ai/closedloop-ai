import { LinkType } from "@repo/api/src/types/artifact";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  REPO_FULL_NAME,
  seedBranch,
  seedRepository,
} from "@/__tests__/integration/delivery-cross-surface-seed-helpers";
import {
  DAY_MS,
  HOUR_MS,
  readSessionKeys,
  type SessionWorld,
  seedKeyedSessions,
  seedSessionWorld,
} from "@/__tests__/integration/session-list-compiled.test-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";
import type { AgentSessionUsageQuery } from "@/app/agent-sessions/validators";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const NOW = Date.now();
const TIMEOUT_MS = 20_000;
const WINDOW = {
  startDate: new Date(NOW - 10 * DAY_MS).toISOString(),
  endDate: new Date(NOW + HOUR_MS).toISOString(),
  quality: "all",
} satisfies AgentSessionUsageQuery;
const REPO_ONE = "acme/one";
const REPO_TWO = "acme/two";
const CODEX = "codex";

const COPY_KEY = "in-claude-copy";
const CANONICAL_KEY = "in-claude";

type RelationWorld = SessionWorld & {
  sessionIds: Map<string, string>;
  sessionKeyByBranchId: Map<string, string>;
};

describeIfDb("Sessions record readers read the list's population", () => {
  async function seedWorld(): Promise<RelationWorld> {
    const world = await seedSessionWorld();
    const at = (offsetMs: number) => new Date(NOW + offsetMs);
    const sessionIds = await seedKeyedSessions(world, {
      [CANONICAL_KEY]: {
        startedAt: at(-HOUR_MS),
        lastActivityAt: at(-HOUR_MS),
        repo: REPO_ONE,
        cost: 2,
      },
      "in-codex": {
        startedAt: at(-2 * HOUR_MS),
        lastActivityAt: at(-2 * HOUR_MS),
        harness: CODEX,
        repo: REPO_TWO,
        cost: 3,
      },
      "out-claude": {
        startedAt: at(-20 * DAY_MS),
        lastActivityAt: at(-20 * DAY_MS),
        repo: REPO_ONE,
        cost: 5,
      },
      [COPY_KEY]: {
        startedAt: at(-HOUR_MS),
        lastActivityAt: at(-HOUR_MS),
        repo: REPO_ONE,
        cost: 1,
      },
    });
    await withDb((db) =>
      db.sessionDetail.update({
        where: { artifactId: requireId(sessionIds, COPY_KEY) },
        data: { canonicalCopyId: requireId(sessionIds, CANONICAL_KEY) },
        select: { artifactId: true },
      })
    );
    const repository = await seedRepository(world.organizationId);
    const sessionKeyByBranchId = new Map<string, string>();
    let prNumber = 100;
    for (const [key, sessionId] of sessionIds) {
      prNumber += 1;
      const branchId = await seedBranch({
        organizationId: world.organizationId,
        userId: world.ownerIds[0],
        ...repository,
        branchName: `relation-${prNumber}`,
        prNumber,
        pr: {
          prState: GitHubPRState.Merged,
          mergedAt: at(-3 * HOUR_MS),
          additions: 10,
          deletions: 2,
        },
        unlinked: true,
      });
      await withDb((db) =>
        db.artifactLink.create({
          data: {
            organizationId: world.organizationId,
            sourceId: sessionId,
            targetId: branchId,
            linkType: LinkType.RelatesTo,
            metadata: {
              linkKind: SessionArtifactLinkKind.SessionPr,
              prRefs: [
                {
                  repositoryFullName: REPO_FULL_NAME,
                  prNumber,
                  relationTypes: [SessionPrRelationType.Created],
                  method: ArtifactRefMethod.PrCreateOutput,
                },
              ],
            },
          },
          select: { id: true },
        })
      );
      sessionKeyByBranchId.set(branchId, key);
    }
    return { ...world, sessionIds, sessionKeyByBranchId };
  }

  async function listRecordKeys(
    world: RelationWorld,
    filters: AgentSessionUsageQuery
  ): Promise<string[]> {
    const listed = await readSessionKeys(world, world.sessionIds, filters);
    return [
      ...listed,
      ...(listed.includes(CANONICAL_KEY) ? [COPY_KEY] : []),
    ].sort();
  }

  function withoutWindow(
    filters: AgentSessionUsageQuery
  ): AgentSessionUsageQuery {
    return { ...filters, startDate: undefined, endDate: undefined };
  }

  const CASES: Record<string, AgentSessionUsageQuery> = {
    window: WINDOW,
    codex: { ...WINDOW, harnesses: [CODEX] },
    claude: { ...WINDOW, harnesses: ["claude"] },
  };

  it(
    "attributes the list's sessions and their copies to their branches, unfiltered and filtered",
    async () => {
      const world = await seedWorld();
      const attributed: Record<string, string[]> = {};
      const listed: Record<string, string[]> = {};
      for (const [name, filters] of Object.entries(CASES)) {
        const summary = await agentSessionsService.getUsageSummary({
          organizationId: world.organizationId,
          filters,
        });
        attributed[name] = (summary.byBranch ?? [])
          .map(
            (branch) =>
              world.sessionKeyByBranchId.get(branch.branchArtifactId) ??
              branch.branchArtifactId
          )
          .sort();
        listed[name] = await listRecordKeys(world, filters);
      }

      expect(attributed).toEqual(listed);
      expect(attributed).toEqual({
        window: [CANONICAL_KEY, COPY_KEY, "in-codex"],
        codex: ["in-codex"],
        claude: [CANONICAL_KEY, COPY_KEY],
      });
    },
    TIMEOUT_MS
  );

  it(
    "counts the merged PRs of the list's sessions and copies with the date window moved to mergedAt",
    async () => {
      const world = await seedWorld();
      const counted: Record<string, number> = {};
      const listed: Record<string, number> = {};
      for (const [name, filters] of Object.entries(CASES)) {
        const summary = await agentSessionsService.getUsageSummary({
          organizationId: world.organizationId,
          filters,
        });
        counted[name] = summary.mergedPrCount ?? -1;
        listed[name] = (
          await listRecordKeys(world, withoutWindow(filters))
        ).length;
      }

      expect(counted).toEqual(listed);
      expect(counted).toEqual({ window: 4, codex: 1, claude: 3 });
    },
    TIMEOUT_MS
  );

  it(
    "measures LOC/$ coverage per numerator record, copies included",
    async () => {
      const world = await seedWorld();
      const coverage: Record<
        string,
        { numeratorSessionCount: number; excludedSessionCount: number }
      > = {};
      for (const [name, filters] of Object.entries(CASES)) {
        const summary = await agentSessionsService.getUsageSummary({
          organizationId: world.organizationId,
          filters,
        });
        coverage[name] = {
          numeratorSessionCount:
            summary.mergedLocPerDollarCoverage?.numeratorSessionCount ?? -1,
          excludedSessionCount:
            summary.mergedLocPerDollarCoverage?.excludedSessionCount ?? -1,
        };
      }

      expect(coverage).toEqual({
        window: { numeratorSessionCount: 4, excludedSessionCount: 1 },
        codex: { numeratorSessionCount: 1, excludedSessionCount: 0 },
        claude: { numeratorSessionCount: 3, excludedSessionCount: 1 },
      });
    },
    TIMEOUT_MS
  );

  it(
    "breaks analytics down over the list's sessions and their copies",
    async () => {
      const world = await seedWorld();
      const [projectId] = world.projectIds;
      await withDb((db) =>
        db.artifact.updateMany({
          where: { id: { in: [...world.sessionIds.values()] } },
          data: { projectId },
        })
      );
      const repoOf: Record<string, string> = {
        [CANONICAL_KEY]: REPO_ONE,
        [COPY_KEY]: REPO_ONE,
        "in-codex": REPO_TWO,
        "out-claude": REPO_ONE,
      };
      const broken: Record<string, Record<string, number>> = {};
      const listed: Record<string, Record<string, number>> = {};
      const projected: Record<string, number> = {};
      const listedRecords: Record<string, number> = {};
      for (const [name, filters] of Object.entries(CASES)) {
        const analytics = await agentSessionsService.getAnalytics({
          organizationId: world.organizationId,
          filters,
        });
        broken[name] = Object.fromEntries(
          analytics.byRepository.map((group) => [
            group.repositoryFullName,
            group.sessionCount,
          ])
        );
        projected[name] =
          analytics.byProject.find((group) => group.projectId === projectId)
            ?.sessionCount ?? 0;
        const keys = await listRecordKeys(world, filters);
        const perRepo: Record<string, number> = {};
        for (const key of keys) {
          const repo = repoOf[key] ?? key;
          perRepo[repo] = (perRepo[repo] ?? 0) + 1;
        }
        listed[name] = perRepo;
        listedRecords[name] = keys.length;
      }

      expect(broken).toEqual(listed);
      expect(broken).toEqual({
        window: { [REPO_ONE]: 2, [REPO_TWO]: 1 },
        codex: { [REPO_TWO]: 1 },
        claude: { [REPO_ONE]: 2 },
      });
      expect(projected).toEqual(listedRecords);
      expect(projected).toEqual({ window: 3, codex: 1, claude: 2 });
    },
    TIMEOUT_MS
  );
});

function requireId(ids: ReadonlyMap<string, string>, key: string): string {
  const id = ids.get(key);
  if (!id) {
    throw new Error(`no seeded session ${key}`);
  }
  return id;
}
