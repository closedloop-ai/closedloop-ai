import { randomUUID } from "node:crypto";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import { BranchIdentityAvailability } from "@repo/api/src/types/branch-identity";
import { GitHubActorType } from "@repo/api/src/types/github-actor";
import { type Prisma, SourceOccurrenceType, withDb } from "@repo/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rankingService } from "../../app/agent-components/ranking/service";
import { agentComponentsService } from "../../app/agent-components/service";
import { AGENT_COMPONENT_LIST_DEFAULT_LIMIT } from "../../app/agent-components/validators";

const ORG_ID = randomUUID();
const USER_ID = randomUUID();
const EDITOR_USER_ID = randomUUID();
const COMPUTE_TARGET_ID = randomUUID();

const SKILL_CONTENT_HASH = "a".repeat(64);
const SKILL_DEFINITION_HASH = "b".repeat(64);

const SESSION_A_ID = randomUUID();
const SESSION_B_ID = randomUUID();

const SKILL_ID = randomUUID();
const PLUGIN_ID = randomUUID();
const PLUGIN_CHILD_ID = randomUUID();
const HOOK_ID = randomUUID();
const CONFIG_ID = randomUUID();

const SKILL_KEY = "my-skill";
const PLUGIN_KEY = "rtk";
const HOOK_KEY = "pre-commit-hook";
const CONFIG_KEY = "settings.json";

const ORPHAN_SKILL_KEY = "orphan-usage-skill";

const listQuery = {
  limit: AGENT_COMPONENT_LIST_DEFAULT_LIMIT,
  offset: 0,
} as Parameters<typeof agentComponentsService.listForOrg>[1];

beforeAll(async () => {
  await withDb(async (db) => {
    await db.organization.create({
      data: {
        id: ORG_ID,
        clerkId: `clerk_org_${ORG_ID}`,
        name: "RealDB Test Org",
        slug: `realdb-test-${ORG_ID}`,
      },
    });

    await db.user.create({
      data: {
        id: USER_ID,
        organizationId: ORG_ID,
        clerkId: `clerk_user_${USER_ID}`,
        email: "seed.user@example.com",
        firstName: "Seed",
        lastName: "User",
      },
    });

    await db.computeTarget.create({
      data: {
        id: COMPUTE_TARGET_ID,
        organizationId: ORG_ID,
        userId: USER_ID,
        machineName: "seed-machine",
        platform: "darwin",
      },
    });

    for (const [artifactId, extSession] of [
      [SESSION_A_ID, "ext-session-a"],
      [SESSION_B_ID, "ext-session-b"],
    ] as const) {
      await db.artifact.create({
        data: {
          id: artifactId,
          organizationId: ORG_ID,
          type: "SESSION",
          name: `Session ${extSession}`,
          slug: `session-${extSession}-${artifactId.slice(0, 8)}`,
          status: "active",
        },
      });
      await db.sessionDetail.create({
        data: {
          organizationId: ORG_ID,
          artifactId,
          computeTargetId: COMPUTE_TARGET_ID,
          externalSessionId: extSession,
          harness: "claude",
          sessionStartedAt: new Date("2026-01-01T00:00:00Z"),
          sessionUpdatedAt: new Date("2026-01-01T01:00:00Z"),
          lastActivityAt: new Date("2026-01-01T01:00:00Z"),
        },
      });
    }

    const seenAt = {
      firstSeenAt: new Date("2026-01-01T00:00:00Z"),
      lastSeenAt: new Date("2026-01-02T00:00:00Z"),
    };

    await db.agentComponent.create({
      data: {
        id: SKILL_ID,
        organizationId: ORG_ID,
        computeTargetId: COMPUTE_TARGET_ID,
        componentKind: "skill",
        externalComponentId: "skill:my-skill",
        harness: "claude",
        name: "My Skill",
        componentKey: SKILL_KEY,
        contentHash: SKILL_CONTENT_HASH,
        ...seenAt,
      },
    });

    const skillDefinitionVersion = await db.definitionVersion.create({
      data: {
        organizationId: ORG_ID,
        componentKind: "skill",
        definitionHash: SKILL_DEFINITION_HASH,
        normalizerContractVersion: 1,
        content: "# My Skill",
      },
    });
    await db.agentComponentVersion.create({
      data: {
        organizationId: ORG_ID,
        componentKind: "skill",
        componentKey: SKILL_KEY,
        contentHash: SKILL_CONTENT_HASH,
        content: "# My Skill",
        definitionVersionId: skillDefinitionVersion.id,
      },
    });
    await db.user.create({
      data: {
        id: EDITOR_USER_ID,
        organizationId: ORG_ID,
        clerkId: `clerk_user_${EDITOR_USER_ID}`,
        email: "editor.user@example.com",
        firstName: "Edith",
        lastName: "Editor",
      },
    });
    await db.gitHubUserConnection.create({
      data: {
        organizationId: ORG_ID,
        userId: EDITOR_USER_ID,
        githubUserId: "9001",
        login: "edith-gh",
        normalizedLogin: "edith-gh",
      },
    });
    await seedGitAuthor(db, {
      organizationId: ORG_ID,
      definitionVersionId: skillDefinitionVersion.id,
      sha: "1".repeat(40),
      recordedAt: new Date("2026-01-01T00:00:00Z"),
      pullRequestNumber: 1,
      providerUserId: "9001",
      login: "edith-gh",
    });
    await seedGitAuthor(db, {
      organizationId: ORG_ID,
      definitionVersionId: skillDefinitionVersion.id,
      sha: "2".repeat(40),
      recordedAt: new Date("2026-01-03T00:00:00Z"),
      pullRequestNumber: 2,
      providerUserId: "9002",
      login: "outside-dev",
    });

    await db.agentComponent.create({
      data: {
        id: PLUGIN_ID,
        organizationId: ORG_ID,
        computeTargetId: COMPUTE_TARGET_ID,
        componentKind: "plugin",
        externalComponentId: "plugin:rtk",
        harness: "claude",
        name: "RTK",
        componentKey: PLUGIN_KEY,
        ...seenAt,
      },
    });
    await db.agentComponent.create({
      data: {
        id: PLUGIN_CHILD_ID,
        organizationId: ORG_ID,
        computeTargetId: COMPUTE_TARGET_ID,
        componentKind: "command",
        externalComponentId: "command:rtk:gain",
        harness: "claude",
        name: "rtk gain",
        componentKey: "rtk:gain",
        packId: PLUGIN_KEY,
        ...seenAt,
      },
    });

    await db.agentComponent.create({
      data: {
        id: HOOK_ID,
        organizationId: ORG_ID,
        computeTargetId: COMPUTE_TARGET_ID,
        componentKind: "hook",
        externalComponentId: "hook:pre-commit",
        harness: "claude",
        name: "Pre Commit Hook",
        componentKey: HOOK_KEY,
        ...seenAt,
      },
    });
    await db.agentComponent.create({
      data: {
        id: CONFIG_ID,
        organizationId: ORG_ID,
        computeTargetId: COMPUTE_TARGET_ID,
        componentKind: "config",
        externalComponentId: "config:settings",
        harness: "claude",
        name: "Settings",
        componentKey: CONFIG_KEY,
        ...seenAt,
      },
    });

    await db.agentComponentSessionUsage.create({
      data: {
        agentSessionId: SESSION_A_ID,
        componentKind: "skill",
        componentKey: SKILL_KEY,
        agentComponentId: SKILL_ID,
        componentVersionHash: SKILL_CONTENT_HASH,
        definitionVersionId: skillDefinitionVersion.id,
        harness: "claude",
        invocationCount: 3,
        errorCount: 0,
      },
    });
    await db.agentComponentSessionUsage.create({
      data: {
        agentSessionId: SESSION_B_ID,
        componentKind: "skill",
        componentKey: SKILL_KEY,
        agentComponentId: SKILL_ID,
        componentVersionHash: SKILL_CONTENT_HASH,
        definitionVersionId: skillDefinitionVersion.id,
        harness: "claude",
        invocationCount: 2,
        errorCount: 1,
      },
    });

    await db.agentComponentSessionUsage.create({
      data: {
        agentSessionId: SESSION_A_ID,
        componentKind: "command",
        componentKey: "rtk:gain",
        agentComponentId: PLUGIN_CHILD_ID,
        harness: "claude",
        invocationCount: 4,
        errorCount: 0,
      },
    });
    await db.agentComponentSessionUsage.create({
      data: {
        agentSessionId: SESSION_B_ID,
        componentKind: "command",
        componentKey: "rtk:gain",
        agentComponentId: PLUGIN_CHILD_ID,
        harness: "claude",
        invocationCount: 6,
        errorCount: 0,
      },
    });

    await db.agentComponentSessionUsage.create({
      data: {
        agentSessionId: SESSION_A_ID,
        componentKind: "skill",
        componentKey: ORPHAN_SKILL_KEY,
        agentComponentId: null,
        harness: "claude",
        invocationCount: 6,
        errorCount: 1,
      },
    });
    await db.agentComponentSessionUsage.create({
      data: {
        agentSessionId: SESSION_B_ID,
        componentKind: "skill",
        componentKey: ORPHAN_SKILL_KEY,
        agentComponentId: null,
        harness: "claude",
        invocationCount: 3,
        errorCount: 1,
      },
    });
  });
});

afterAll(async () => {
  await withDb(async (db) => {
    await db.agentComponentSessionUsage.deleteMany({
      where: { agentSessionId: { in: [SESSION_A_ID, SESSION_B_ID] } },
    });
    await db.agentComponent.deleteMany({ where: { organizationId: ORG_ID } });
    await db.sessionDetail.deleteMany({
      where: { artifactId: { in: [SESSION_A_ID, SESSION_B_ID] } },
    });
    await db.artifact.deleteMany({ where: { organizationId: ORG_ID } });
    await db.computeTarget.deleteMany({ where: { organizationId: ORG_ID } });
    await db.user.deleteMany({ where: { organizationId: ORG_ID } });
    await db.organization.deleteMany({ where: { id: ORG_ID } });
  });
});

describe("FEA-2923 cloud read path against REAL Postgres", () => {
  it("listForOrg aggregates org-wide usage, rolls up plugin child usage, and reports null usage for hook/config", async () => {
    const res = await agentComponentsService.listForOrg(ORG_ID, listQuery);

    const bySlug = new Map(res.items.map((i) => [i.slug, i]));
    const byKind = new Map(res.items.map((i) => [i.kind, i]));

    expect(res.items).toHaveLength(6);
    expect(res.total).toBe(6);

    const skill = bySlug.get(`skill::${SKILL_DEFINITION_HASH}`);
    expect(skill, "skill row present").toBeDefined();
    expect(skill?.invocations).toBe(5);
    expect(skill?.sessions).toBe(2);

    const orphanSkill = bySlug.get(`skill::${ORPHAN_SKILL_KEY}`);
    expect(orphanSkill, "orphan-only skill present on the list").toBeDefined();
    expect(orphanSkill?.invocations).toBe(9);
    expect(orphanSkill?.sessions).toBe(2);

    const plugin = byKind.get("plugin");
    expect(plugin, "plugin row present").toBeDefined();
    expect(plugin?.invocations).toBe(10);
    expect(plugin?.sessions).toBe(2);

    const hook = byKind.get("hook");
    const config = byKind.get("config");
    expect(hook?.invocations).toBe(0);
    expect(hook?.sessions).toBe(0);
    expect(config?.invocations).toBe(0);
    expect(config?.sessions).toBe(0);

    expect(skill?.collaborators).toEqual(["Edith Editor", "outside-dev"]);
    expect(skill?.owner).toBe("Edith Editor");
  });

  it("getDetailForOrg returns a detail whose sessionsTab is NON-EMPTY (the FEA-2923 gap)", async () => {
    const detail = await agentComponentsService.getDetailForOrg(
      ORG_ID,
      `skill::${SKILL_KEY}`
    );

    expect(detail, "skill detail resolves (not 404)").not.toBeNull();
    expect(detail?.invocations).toBe(5);
    expect(detail?.sessions).toBe(2);

    expect(detail?.sessionsTab.length).toBe(2);
    const tabIds = new Set(detail?.sessionsTab.map((s) => s.id));
    expect(tabIds.has(SESSION_A_ID)).toBe(true);
    expect(tabIds.has(SESSION_B_ID)).toBe(true);

    const usageById = new Map(
      detail?.usageSessions.map((u) => [u.sessionId, u.invocationCount])
    );
    expect(usageById.get(SESSION_A_ID)).toBe(3);
    expect(usageById.get(SESSION_B_ID)).toBe(2);
  });

  it("getDetailForOrg plugin detail rolls up child usage into totals + sessionsTab", async () => {
    const detail = await agentComponentsService.getDetailForOrg(
      ORG_ID,
      `plugin::${PLUGIN_KEY}`
    );

    expect(detail, "plugin detail resolves").not.toBeNull();
    expect(detail?.invocations).toBe(10);
    expect(detail?.sessions).toBe(2);
    expect(detail?.sessionsTab.length).toBe(2);

    const usageById = new Map(
      detail?.usageSessions.map((u) => [u.sessionId, u.invocationCount])
    );
    expect(usageById.get(SESSION_A_ID)).toBe(4);
    expect(usageById.get(SESSION_B_ID)).toBe(6);
  });

  it("getDetailForOrg resolves the orphan-only path (usage but no inventory row) — not 404", async () => {
    const orphanKey = "orphan-only-skill";
    await withDb((db) =>
      db.agentComponentSessionUsage.create({
        data: {
          agentSessionId: SESSION_A_ID,
          componentKind: "skill",
          componentKey: orphanKey,
          agentComponentId: null,
          harness: "claude",
          invocationCount: 7,
          errorCount: 0,
        },
      })
    );

    try {
      const detail = await agentComponentsService.getDetailForOrg(
        ORG_ID,
        `skill::${orphanKey}`
      );

      expect(detail, "orphan-only detail resolves (not 404)").not.toBeNull();
      expect(detail?.invocations).toBe(7);
      expect(detail?.sessions).toBe(1);
      expect(detail?.sessionsTab.length).toBe(1);
      expect(detail?.sessionsTab[0]?.id).toBe(SESSION_A_ID);
    } finally {
      await withDb((db) =>
        db.agentComponentSessionUsage.deleteMany({
          where: { agentSessionId: SESSION_A_ID, componentKey: orphanKey },
        })
      );
    }
  });

  it("getDetailForOrg 404s a genuinely unknown identity", async () => {
    const detail = await agentComponentsService.getDetailForOrg(
      ORG_ID,
      "skill::does-not-exist"
    );
    expect(detail).toBeNull();
  });

  it("whitlockk (contentHash collision, real DB): a skill and a command with identical bytes keep DISTINCT authors", async () => {
    const collideOrgId = randomUUID();
    const collideTargetId = randomUUID();
    const collideUserId = randomUUID();
    const sharedContentHash = "c".repeat(64);
    const skillFp = "d".repeat(64);
    const commandFp = "e".repeat(64);
    const collideKey = "collide-me";
    const skillAuthorId = randomUUID();
    const commandAuthorId = randomUUID();

    await withDb(async (db) => {
      await db.organization.create({
        data: {
          id: collideOrgId,
          clerkId: `clerk_org_${collideOrgId}`,
          name: "Collision Test Org",
          slug: `collide-${collideOrgId}`,
        },
      });
      await db.user.createMany({
        data: [
          {
            id: collideUserId,
            organizationId: collideOrgId,
            clerkId: `clerk_user_${collideUserId}`,
            email: "collide.seed@example.com",
            firstName: "Collide",
            lastName: "Seed",
          },
          {
            id: skillAuthorId,
            organizationId: collideOrgId,
            clerkId: `clerk_user_${skillAuthorId}`,
            email: "skill.author@example.com",
            firstName: "Skill",
            lastName: "Author",
          },
          {
            id: commandAuthorId,
            organizationId: collideOrgId,
            clerkId: `clerk_user_${commandAuthorId}`,
            email: "command.author@example.com",
            firstName: "Command",
            lastName: "Author",
          },
        ],
      });
      await db.computeTarget.create({
        data: {
          id: collideTargetId,
          organizationId: collideOrgId,
          userId: collideUserId,
          machineName: "collide-machine",
          platform: "darwin",
        },
      });
      for (const [kind, fp, authorId, providerUserId, sha] of [
        ["skill", skillFp, skillAuthorId, "7001", "3".repeat(40)],
        ["command", commandFp, commandAuthorId, "7002", "4".repeat(40)],
      ] as const) {
        await db.agentComponent.create({
          data: {
            organizationId: collideOrgId,
            computeTargetId: collideTargetId,
            componentKind: kind,
            externalComponentId: `${kind}:${collideKey}`,
            harness: "claude",
            name: `${kind} collide`,
            componentKey: collideKey,
            contentHash: sharedContentHash,
            firstSeenAt: new Date("2026-01-01T00:00:00Z"),
            lastSeenAt: new Date("2026-01-02T00:00:00Z"),
          },
        });
        const dv = await db.definitionVersion.create({
          data: {
            organizationId: collideOrgId,
            componentKind: kind,
            definitionHash: fp,
            normalizerContractVersion: 1,
            content: "# same bytes",
          },
        });
        await db.agentComponentVersion.create({
          data: {
            organizationId: collideOrgId,
            componentKind: kind,
            componentKey: collideKey,
            contentHash: sharedContentHash,
            content: "# same bytes",
            definitionVersionId: dv.id,
          },
        });
        await db.gitHubUserConnection.create({
          data: {
            organizationId: collideOrgId,
            userId: authorId,
            githubUserId: providerUserId,
            login: `${kind}-author`,
            normalizedLogin: `${kind}-author`,
          },
        });
        await seedGitAuthor(db, {
          organizationId: collideOrgId,
          definitionVersionId: dv.id,
          sha,
          recordedAt: new Date("2026-01-01T00:00:00Z"),
          pullRequestNumber: Number(providerUserId),
          providerUserId,
          login: `${kind}-author`,
        });
      }
    });

    try {
      const res = await agentComponentsService.listForOrg(
        collideOrgId,
        listQuery
      );
      const byKind = new Map(res.items.map((i) => [i.kind, i]));
      expect(res.items).toHaveLength(2);
      expect(byKind.get("skill")?.collaborators).toEqual(["Skill Author"]);
      expect(byKind.get("command")?.collaborators).toEqual(["Command Author"]);
    } finally {
      await withDb(async (db) => {
        await db.agentComponent.deleteMany({
          where: { organizationId: collideOrgId },
        });
        await db.artifact.deleteMany({
          where: { organizationId: collideOrgId },
        });
        await db.computeTarget.deleteMany({
          where: { organizationId: collideOrgId },
        });
        await db.user.deleteMany({ where: { organizationId: collideOrgId } });
        await db.organization.delete({ where: { id: collideOrgId } });
      });
    }
  });

  it("rankingService stack-ranks components by org-wide invocations", async () => {
    const ranking = await rankingService.getRanking({
      organizationId: ORG_ID,
      limit: 50,
    });

    const bySlug = new Map(ranking.items.map((i) => [i.slug, i]));
    const plugin = bySlug.get(`plugin::${PLUGIN_KEY}`);
    const skill = bySlug.get(`skill::${SKILL_KEY}`);

    expect(plugin?.invocations).toBe(10);
    expect(plugin?.sessions).toBe(2);
    expect(skill?.invocations).toBe(5);
    expect(skill?.sessions).toBe(2);
    expect(skill?.errorRate).toBeCloseTo(0.2, 5);

    const orphanSkill = bySlug.get(`skill::${ORPHAN_SKILL_KEY}`);
    expect(orphanSkill, "orphan-only skill ranked").toBeDefined();
    expect(orphanSkill?.invocations).toBe(9);
    expect(orphanSkill?.sessions).toBe(2);
    expect(orphanSkill?.errorRate).toBeCloseTo(2 / 9, 5);

    expect(plugin?.rank).toBeLessThan(orphanSkill?.rank as number);
    expect(orphanSkill?.rank).toBeLessThan(skill?.rank as number);
  });
});

async function seedGitAuthor(
  db: Prisma.TransactionClient,
  input: {
    organizationId: string;
    definitionVersionId: string;
    sha: string;
    recordedAt: Date;
    pullRequestNumber: number;
    providerUserId: string;
    login: string;
  }
): Promise<void> {
  await db.sourceOccurrence.create({
    data: {
      organizationId: input.organizationId,
      definitionVersionId: input.definitionVersionId,
      occurrenceType: SourceOccurrenceType.repository,
      repoFullName: GIT_AUTHOR_REPOSITORY,
      repoPath: ".claude/skills/my-skill/SKILL.md",
      repoCommit: input.sha,
      createdAt: input.recordedAt,
    },
    select: { id: true },
  });
  const branchName = `feature/pr-${input.pullRequestNumber}`;
  const branch = await db.artifact.create({
    data: {
      organizationId: input.organizationId,
      type: ArtifactType.Branch,
      name: branchName,
      status: BranchStatus.Open,
      branch: {
        create: {
          organizationId: input.organizationId,
          repositoryFullName: GIT_AUTHOR_REPOSITORY,
          branchName,
          pushCoverageAvailability: BranchIdentityAvailability.Complete,
        },
      },
    },
    select: { id: true },
  });
  await db.pullRequestDetail.create({
    data: {
      organizationId: input.organizationId,
      branchArtifactId: branch.id,
      repositoryFullName: GIT_AUTHOR_REPOSITORY,
      number: input.pullRequestNumber,
      mergeCommitSha: input.sha,
      authorProviderUserId: input.providerUserId,
      authorActorType: GitHubActorType.User,
      authorLogin: input.login,
    },
    select: { id: true },
  });
}

const GIT_AUTHOR_REPOSITORY = "acme/agents";
