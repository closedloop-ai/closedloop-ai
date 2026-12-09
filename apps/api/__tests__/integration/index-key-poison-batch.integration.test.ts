import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  BTREE_INDEX_TUPLE_MAX_BYTES,
  buildSession,
  buildSessionsPayload,
  createSyncFixture,
  HEALTHY_HARNESS,
  HEALTHY_SESSION_ID,
  overLimitValue,
} from "@/__tests__/support/index-key-poison.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { desktopComponentsSyncService } from "@/app/desktop/components/sync/service";
import type { DesktopAgentComponentsPayload } from "@/lib/desktop-agent-sessions-schema";
import { projectIndexKey } from "@/lib/index-key-projection";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const OVER_LIMIT_VALUE = overLimitValue("iss-8069");
const OVER_LIMIT_ALTERNATE = overLimitValue("iss-8069-alternate");

const HEALTHY_COMPONENT_ID = "skill::healthy-sibling";
const HEALTHY_COMPONENT_HASH =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const organizations = createCommittedTestOrganizationTracker();

function createFixture() {
  return organizations
    .create()
    .then((organizationId) =>
      createSyncFixture(organizationId, "iss-8069-machine")
    );
}

type SyncedComponentInput = DesktopAgentComponentsPayload["components"][number];

function buildComponent(
  overrides: Partial<SyncedComponentInput>
): SyncedComponentInput {
  return {
    externalId: HEALTHY_COMPONENT_ID,
    componentKind: "skill",
    harness: "claude-code",
    name: "Healthy sibling",
    componentKey: "healthy-sibling",
    version: null,
    description: null,
    sourceUrl: null,
    installPath: ".claude/skills/healthy-sibling/SKILL.md",
    packId: null,
    scope: null,
    projectPath: null,
    metadata: null,
    content: "# healthy sibling",
    contentHash: HEALTHY_COMPONENT_HASH,
    ...overrides,
  } as SyncedComponentInput;
}

function buildComponentsPayload(
  components: SyncedComponentInput[]
): DesktopAgentComponentsPayload {
  return {
    schemaVersion: 1,
    batchId: "5d2e0a41-7c3b-4f2e-8a9d-1b6c4e5f7a80",
    syncMode: AgentSessionSyncMode.Incremental,
    componentCount: components.length,
    components,
  } as DesktopAgentComponentsPayload;
}

function readSessions(computeTargetId: string) {
  return withDb((db) =>
    db.sessionDetail.findMany({
      where: { computeTargetId },
      select: {
        externalSessionId: true,
        harness: true,
        model: true,
        repositoryFullName: true,
      },
    })
  );
}

function readComponents(computeTargetId: string) {
  return withDb((db) =>
    db.agentComponent.findMany({
      where: { computeTargetId },
      select: {
        externalComponentId: true,
        contentHash: true,
        content: true,
      },
    })
  );
}

function indexKeyByteLengths(row: {
  externalSessionId: string;
  harness: string;
  model: string | null;
  repositoryFullName: string | null;
}): number[] {
  return [row.externalSessionId, row.harness, row.model, row.repositoryFullName]
    .filter((value): value is string => value !== null)
    .map((value) => Buffer.byteLength(value, "utf8"));
}

afterEach(async () => {
  await organizations.cleanup();
});

describeIfDb(
  "ISS-8069 — over-long index keys must not poison a sync batch",
  () => {
    it("persists a session whose harness, model, repository and id all exceed the btree tuple limit, and leaves its batch sibling durable", async () => {
      const fixture = await createFixture();

      await agentSessionsService.upsertSessions(
        {
          organizationId: fixture.organizationId,
          userId: fixture.userId,
          computeTargetId: fixture.computeTargetId,
        },
        buildSessionsPayload([
          buildSession({}),
          buildSession({
            externalSessionId: `ext-poison-${OVER_LIMIT_VALUE}`,
            harness: OVER_LIMIT_VALUE,
            model: OVER_LIMIT_VALUE,
            attribution: {
              repositoryFullName: `acme/${OVER_LIMIT_VALUE}`,
              worktreePath: null,
              sourceArtifactId: null,
              sourceLoopId: null,
              baseBranch: null,
            },
          }),
        ])
      );

      const rows = await readSessions(fixture.computeTargetId);

      expect(rows).toHaveLength(2);

      const sibling = rows.find(
        (row) => row.externalSessionId === HEALTHY_SESSION_ID
      );
      expect(sibling?.harness).toBe(HEALTHY_HARNESS);
      expect(sibling?.model).toBe("claude-opus");

      const poison = rows.find(
        (row) => row.externalSessionId !== HEALTHY_SESSION_ID
      );
      expect(poison).toBeDefined();
      expect(poison?.harness).not.toBe("");
      expect(poison?.repositoryFullName).not.toBeNull();
      const storedKeyBytes = poison ? indexKeyByteLengths(poison) : [];
      expect(storedKeyBytes).toHaveLength(4);
      for (const byteLength of storedKeyBytes) {
        expect(byteLength).toBeGreaterThan(0);
        expect(byteLength).toBeLessThan(BTREE_INDEX_TUPLE_MAX_BYTES);
      }
    });

    it("re-syncing the same over-long session resolves to the same row instead of minting a second", async () => {
      const fixture = await createFixture();
      const context = {
        organizationId: fixture.organizationId,
        userId: fixture.userId,
        computeTargetId: fixture.computeTargetId,
      };
      const poison = buildSession({
        externalSessionId: `ext-poison-${OVER_LIMIT_VALUE}`,
        harness: OVER_LIMIT_VALUE,
      });

      await agentSessionsService.upsertSessions(
        context,
        buildSessionsPayload([poison])
      );
      await agentSessionsService.upsertSessions(
        context,
        buildSessionsPayload([poison])
      );

      expect(await readSessions(fixture.computeTargetId)).toHaveLength(1);
    });

    it("keeps two DIFFERENT over-long session ids on two different rows", async () => {
      const fixture = await createFixture();

      await agentSessionsService.upsertSessions(
        {
          organizationId: fixture.organizationId,
          userId: fixture.userId,
          computeTargetId: fixture.computeTargetId,
        },
        buildSessionsPayload([
          buildSession({ externalSessionId: `ext-poison-${OVER_LIMIT_VALUE}` }),
          buildSession({
            externalSessionId: `ext-poison-${OVER_LIMIT_ALTERNATE}`,
          }),
        ])
      );

      const rows = await readSessions(fixture.computeTargetId);
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((row) => row.externalSessionId)).size).toBe(2);
    });

    it("syncs a component inventory whose content hash exceeds the tuple limit, and leaves its batch sibling durable", async () => {
      const fixture = await createFixture();

      const result = await desktopComponentsSyncService.sync({
        clerkUserId: null,
        computeTargetId: fixture.computeTargetId,
        organizationId: fixture.organizationId,
        userId: fixture.userId,
        payload: buildComponentsPayload([
          buildComponent({}),
          buildComponent({
            externalId: "skill::poison",
            componentKey: "poison",
            content: "# poison",
            contentHash: OVER_LIMIT_VALUE,
          }),
        ]),
      });

      expect(result.ok).toBe(true);

      const rows = await readComponents(fixture.computeTargetId);
      expect(rows).toHaveLength(2);

      const sibling = rows.find(
        (row) => row.externalComponentId === HEALTHY_COMPONENT_ID
      );
      expect(sibling?.contentHash).toBe(HEALTHY_COMPONENT_HASH);

      const poison = rows.find(
        (row) => row.externalComponentId === "skill::poison"
      );
      expect(poison).toBeDefined();
      expect(Buffer.byteLength(poison?.contentHash ?? "", "utf8")).toBeLessThan(
        BTREE_INDEX_TUPLE_MAX_BYTES
      );
      expect(poison?.content).toBe("# poison");
    });
  }
);

describeIfDb("ISS-8254 — the projected index-key namespace is reserved", () => {
  it("keeps a long session id and a replay of its projected key on two different rows", async () => {
    const fixture = await createFixture();

    const longSessionId = `ext-poison-${OVER_LIMIT_VALUE}`;
    const replayedProjectedKey = projectIndexKey(longSessionId).value;

    await agentSessionsService.upsertSessions(
      {
        organizationId: fixture.organizationId,
        userId: fixture.userId,
        computeTargetId: fixture.computeTargetId,
      },
      buildSessionsPayload([
        buildSession({ externalSessionId: longSessionId }),
        buildSession({ externalSessionId: replayedProjectedKey }),
      ])
    );

    const rows = await readSessions(fixture.computeTargetId);

    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.externalSessionId)).size).toBe(2);

    expect(
      rows.some((row) => row.externalSessionId === replayedProjectedKey)
    ).toBe(true);
  });

  it("re-syncing the replayed key stays on its own row instead of adopting the long session's", async () => {
    const fixture = await createFixture();
    const context = {
      organizationId: fixture.organizationId,
      userId: fixture.userId,
      computeTargetId: fixture.computeTargetId,
    };
    const longSessionId = `ext-poison-${OVER_LIMIT_VALUE}`;
    const replayedProjectedKey = projectIndexKey(longSessionId).value;

    await agentSessionsService.upsertSessions(
      context,
      buildSessionsPayload([buildSession({ externalSessionId: longSessionId })])
    );
    await agentSessionsService.upsertSessions(
      context,
      buildSessionsPayload([
        buildSession({ externalSessionId: replayedProjectedKey }),
      ])
    );
    await agentSessionsService.upsertSessions(
      context,
      buildSessionsPayload([
        buildSession({ externalSessionId: replayedProjectedKey }),
      ])
    );

    expect(await readSessions(fixture.computeTargetId)).toHaveLength(2);
  });
});
