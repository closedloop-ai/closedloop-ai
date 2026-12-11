import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  type AgentComponentInvocationCompleteGeneration,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
  AgentComponentInvocationSyncAckState,
  type AgentComponentInvocationSyncItem,
  AgentComponentInvocationSyncRejectReason,
} from "@repo/api/src/types/agent-component-invocation";
import { AGENT_COMPONENT_SYNC_SCHEMA_VERSION } from "@repo/api/src/types/agent-component-sync-schema-version";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedComponent,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { normalizeCommandComponentKey } from "@repo/lib/sessions/command-user-turn-id";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { agentComponentsService } from "@/app/agent-components/service";
import { loadAgentComponentInvocationReadPage } from "@/app/agent-components/service/invocation-read";
import { agentComponentListQuerySchema } from "@/app/agent-components/validators";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { agentComponentInvocationsService } from "@/app/agent-sessions/service/component-invocations";
import { desktopAgentComponentInvocationsSyncService } from "@/app/desktop/agent-sessions/invocations/sync/service";
import { desktopComponentsSyncService } from "@/app/desktop/components/sync/service";
import { parseDesktopAgentComponentsPayload } from "@/lib/desktop-agent-components-parse";
import { parseDesktopAgentSessionsPayload } from "@/lib/desktop-agent-sessions-schema";
import {
  computeAgentComponentInvocationGenerationId,
  prepareAgentComponentInvocationSyncParts,
} from "../../../desktop/src/main/agent-sync/agent-component-invocation-sync-payload.js";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const committedOrganizations = createCommittedTestOrganizationTracker();

const SESSION_STARTED_AT = "2026-06-12T09:00:00.000Z";
const SESSION_UPDATED_AT = "2026-06-12T11:00:00.000Z";
const INVOKED_AT = "2026-06-12T10:15:00.000Z";
const SOURCE_UPDATED_AT = "2026-06-12T11:05:00.000Z";
const ALPHA_SESSION_ID = "iss9788-lanes-alpha";
const DEPLOY_COMMAND_KEY = normalizeCommandComponentKey("deploy");
const KEY_SEPARATOR = String.fromCharCode(0);
const BETA_SESSION_ID = "iss9788-lanes-beta";

const TARGET_COMPONENT_COUNT = 3;
const TARGET_INVOCATION_COUNT = 4;
const TARGET_CODE_REVIEW_INVOCATIONS = 3;
const TARGET_DEPLOY_INVOCATIONS = 1;
const TARGET_ALPHA_INVOCATIONS = 3;
const TARGET_BETA_INVOCATIONS = 1;

const FOREIGN_COMPONENT_KEY = "foreign-skill";
const FOREIGN_INVOCATION_COUNT = 1;

type SeededOrganization = {
  organizationId: string;
  userId: string;
  computeTargetId: string;
  components: SyncedComponent[];
  generations: AgentComponentInvocationCompleteGeneration[];
};

type SeededCorpus = {
  target: SeededOrganization;
  foreign: SeededOrganization;
};

let corpus: SeededCorpus;

beforeAll(async () => {
  if (hasDatabase) {
    corpus = await seedCorpus();
  }
});

afterAll(() => committedOrganizations.cleanup());

describeIfDb(
  "Component and invocation lanes: Local vs Cloud reconciliation (ISS-9788)",
  () => {
    it("accepts historical invocation replay from a new machine without copying parent sessions", async () => {
      const computeTargetId = await createComputeTarget(
        corpus.target.organizationId,
        corpus.target.userId,
        "invocation-replay-new-machine"
      );
      const part = prepareAgentComponentInvocationSyncParts(
        corpus.target.generations[0]
      )[0];
      const result = await agentComponentInvocationsService.ingestPart({
        organizationId: corpus.target.organizationId,
        computeTargetId,
        part,
      });
      expect(result).toEqual({
        ok: true,
        value: { state: AgentComponentInvocationSyncAckState.Activated },
      });
      const sessionsOnNewMachine = await withDb((db) =>
        db.sessionDetail.count({ where: { computeTargetId } })
      );
      expect(sessionsOnNewMachine).toBe(0);
    });

    it("does not resolve another organization's historical session", async () => {
      const part = prepareAgentComponentInvocationSyncParts(
        corpus.foreign.generations[0]
      )[0];
      const result = await agentComponentInvocationsService.ingestPart({
        organizationId: corpus.target.organizationId,
        computeTargetId: corpus.target.computeTargetId,
        part,
      });
      expect(result).toEqual({
        ok: false,
        error: AgentComponentInvocationSyncRejectReason.SessionMissing,
      });
    });

    it("does not choose between duplicate historical sessions on different machines", async () => {
      const scope = {
        organizationId: corpus.target.organizationId,
        userId: corpus.target.userId,
      };
      const sourceA = await createComputeTarget(
        scope.organizationId,
        scope.userId,
        "invocation-replay-source-a"
      );
      const sourceB = await createComputeTarget(
        scope.organizationId,
        scope.userId,
        "invocation-replay-source-b"
      );
      const externalSessionId = "invocation-replay-ambiguous";
      await ingestParentSessions(
        { ...scope, computeTargetId: sourceA },
        [externalSessionId],
        "invocation-replay-source-a"
      );
      await ingestParentSessions(
        { ...scope, computeTargetId: sourceB },
        [externalSessionId],
        "invocation-replay-source-b"
      );
      const historical = generation(externalSessionId, [
        item(
          "ambiguous-1",
          externalSessionId,
          AgentComponentInvocationKind.Skill,
          "code-review",
          0
        ),
      ]);
      const part = prepareAgentComponentInvocationSyncParts(historical)[0];
      expect(
        await agentComponentInvocationsService.ingestPart({
          organizationId: scope.organizationId,
          computeTargetId: corpus.target.computeTargetId,
          part,
        })
      ).toEqual({
        ok: false,
        error: AgentComponentInvocationSyncRejectReason.SessionMissing,
      });
    });

    it("reconciles the desktop's shipped inventory against the cloud's component list", async () => {
      const local = corpus.target.components.map((component) =>
        encodeComponentSlug(
          component.componentKind,
          component.componentKey,
          component.name
        )
      );
      const cloud = await agentComponentsService.listForOrg(
        corpus.target.organizationId,
        agentComponentListQuerySchema.parse({})
      );

      expect(
        cloud.items.map((item) => item.slug).sort(),
        "every component the desktop shipped must be listed once, and nothing else"
      ).toEqual([...local].sort());
      expect(cloud.total).toBe(local.length);
      expect(local).toHaveLength(TARGET_COMPONENT_COUNT);

      const foreign = await agentComponentsService.listForOrg(
        corpus.foreign.organizationId,
        agentComponentListQuerySchema.parse({})
      );
      const foreignSlug = encodeComponentSlug(
        AgentComponentKind.Skill,
        FOREIGN_COMPONENT_KEY
      );
      expect(foreign.items.map((item) => item.slug)).toEqual([foreignSlug]);
      expect(cloud.items.map((item) => item.slug)).not.toContain(foreignSlug);
    });

    it("reconciles the desktop's prepared invocation parts against the cloud's per-component read", async () => {
      const localByComponent = new Map<string, number>();
      const localBySession = new Map<string, number>();
      for (const generation of corpus.target.generations) {
        for (const part of prepareAgentComponentInvocationSyncParts(
          generation
        )) {
          for (const item of part.items) {
            const key = `${item.kind}${KEY_SEPARATOR}${item.componentKey}`;
            localByComponent.set(key, (localByComponent.get(key) ?? 0) + 1);
            localBySession.set(
              item.sourceSessionId,
              (localBySession.get(item.sourceSessionId) ?? 0) + 1
            );
          }
        }
      }

      const inventory = await agentComponentsService.listForOrg(
        corpus.target.organizationId,
        agentComponentListQuerySchema.parse({})
      );
      const cloudBySession = new Map<string, number>();
      let cloudTotal = 0;
      for (const [key, localCount] of localByComponent) {
        const [kind, componentKey] = key.split(KEY_SEPARATOR) as [
          string,
          string,
        ];
        const page = await withDb((db) =>
          loadAgentComponentInvocationReadPage(db, {
            organizationId: corpus.target.organizationId,
            kind,
            key: componentKey,
            inventoryIds: inventory.items
              .filter(
                (item) =>
                  item.slug === encodeComponentSlug(kind, componentKey, null)
              )
              .map((item) => item.id),
          })
        );
        expect(
          page.total,
          `the cloud read and the desktop partition must count one invocation population for ${kind}:${componentKey}`
        ).toBe(localCount);
        cloudTotal += page.total;
        for (const row of page.items) {
          cloudBySession.set(
            row.externalSessionId,
            (cloudBySession.get(row.externalSessionId) ?? 0) + 1
          );
        }
      }

      expect(Object.fromEntries(cloudBySession)).toEqual(
        Object.fromEntries(localBySession)
      );
      expect(cloudTotal).toBe(TARGET_INVOCATION_COUNT);
      expect(
        localByComponent.get(
          `${AgentComponentInvocationKind.Skill}${KEY_SEPARATOR}code-review`
        )
      ).toBe(TARGET_CODE_REVIEW_INVOCATIONS);
      expect(
        localByComponent.get(
          `${AgentComponentInvocationKind.Command}${KEY_SEPARATOR}${DEPLOY_COMMAND_KEY}`
        )
      ).toBe(TARGET_DEPLOY_INVOCATIONS);
      expect(localBySession.get(ALPHA_SESSION_ID)).toBe(
        TARGET_ALPHA_INVOCATIONS
      );
      expect(localBySession.get(BETA_SESSION_ID)).toBe(TARGET_BETA_INVOCATIONS);

      const foreignInventory = await agentComponentsService.listForOrg(
        corpus.foreign.organizationId,
        agentComponentListQuerySchema.parse({})
      );
      const foreignPage = await withDb((db) =>
        loadAgentComponentInvocationReadPage(db, {
          organizationId: corpus.foreign.organizationId,
          kind: AgentComponentInvocationKind.Skill,
          key: FOREIGN_COMPONENT_KEY,
          inventoryIds: foreignInventory.items.map((item) => item.id),
        })
      );
      expect(foreignPage.total).toBe(FOREIGN_INVOCATION_COUNT);
      const leaked = await withDb((db) =>
        loadAgentComponentInvocationReadPage(db, {
          organizationId: corpus.target.organizationId,
          kind: AgentComponentInvocationKind.Skill,
          key: FOREIGN_COMPONENT_KEY,
          inventoryIds: foreignInventory.items.map((item) => item.id),
        })
      );
      expect(
        leaked.total,
        "a read that lost `session.artifact.organizationId` folds the foreign invocation in"
      ).toBe(0);
    });
  }
);

function buildTargetComponents(): SyncedComponent[] {
  return [
    component(AgentComponentKind.Skill, "code-review"),
    component(AgentComponentKind.Command, DEPLOY_COMMAND_KEY),
    component(AgentComponentKind.Hook, "pre-commit"),
  ];
}

function buildTargetGenerations(): AgentComponentInvocationCompleteGeneration[] {
  return [
    generation(ALPHA_SESSION_ID, [
      item(
        "a1",
        ALPHA_SESSION_ID,
        AgentComponentInvocationKind.Skill,
        "code-review",
        0
      ),
      item(
        "a2",
        ALPHA_SESSION_ID,
        AgentComponentInvocationKind.Command,
        DEPLOY_COMMAND_KEY,
        1
      ),
      item(
        "a3",
        ALPHA_SESSION_ID,
        AgentComponentInvocationKind.Skill,
        "code-review",
        2
      ),
    ]),
    generation(BETA_SESSION_ID, [
      item(
        "b1",
        BETA_SESSION_ID,
        AgentComponentInvocationKind.Skill,
        "code-review",
        0
      ),
    ]),
  ];
}

async function seedCorpus(): Promise<SeededCorpus> {
  const target = await seedOrganization({
    machineName: "iss9788-target",
    sessionIds: [ALPHA_SESSION_ID, BETA_SESSION_ID],
    components: buildTargetComponents(),
    generations: buildTargetGenerations(),
  });
  const foreignSessionId = "iss9788-lanes-foreign";
  const foreign = await seedOrganization({
    machineName: "iss9788-foreign",
    sessionIds: [foreignSessionId],
    components: [component(AgentComponentKind.Skill, FOREIGN_COMPONENT_KEY)],
    generations: [
      generation(foreignSessionId, [
        item(
          "f1",
          foreignSessionId,
          AgentComponentInvocationKind.Skill,
          FOREIGN_COMPONENT_KEY,
          0
        ),
      ]),
    ],
  });
  return { target, foreign };
}

async function seedOrganization(input: {
  machineName: string;
  sessionIds: string[];
  components: SyncedComponent[];
  generations: AgentComponentInvocationCompleteGeneration[];
}): Promise<SeededOrganization> {
  const organizationId = await committedOrganizations.create();
  const user = await createTestUser(organizationId);
  const computeTargetId = await createComputeTarget(
    organizationId,
    user.id,
    input.machineName
  );
  const scope = { organizationId, userId: user.id, computeTargetId };

  await ingestParentSessions(scope, input.sessionIds, input.machineName);
  await ingestComponents(scope, input.components, input.machineName);
  await ingestGenerations(scope, input.generations, input.machineName);

  return {
    organizationId,
    userId: user.id,
    computeTargetId,
    components: input.components,
    generations: input.generations,
  };
}

type IngestScope = {
  organizationId: string;
  userId: string;
  computeTargetId: string;
};

async function ingestParentSessions(
  scope: IngestScope,
  sessionIds: string[],
  machineName: string
): Promise<void> {
  const parsed = parseDesktopAgentSessionsPayload({
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "00000000-0000-4000-8000-000000009788",
    syncMode: AgentSessionSyncMode.Backfill,
    sessionCount: sessionIds.length,
    sessions: sessionIds.map((externalSessionId) => ({
      externalSessionId,
      name: externalSessionId,
      status: SESSION_STATUS.ACTIVE,
      harness: "claude",
      startedAt: SESSION_STARTED_AT,
      updatedAt: SESSION_UPDATED_AT,
      agents: [],
      events: [],
      tokenUsageByModel: [],
    })),
  });
  if (!parsed.ok) {
    throw new Error(
      `${machineName}: session fixture failed the cloud ingress contract: ${parsed.reason}`
    );
  }
  await agentSessionsService.upsertSessions(scope, parsed.payload);
}

async function ingestComponents(
  scope: IngestScope,
  components: SyncedComponent[],
  machineName: string
): Promise<void> {
  const parsed = parseDesktopAgentComponentsPayload({
    schemaVersion: AGENT_COMPONENT_SYNC_SCHEMA_VERSION,
    batchId: "00000000-0000-4000-8000-000000009789",
    syncMode: AgentSessionSyncMode.Backfill,
    componentCount: components.length,
    components,
  });
  if (!parsed.ok) {
    throw new Error(
      `${machineName}: component fixture failed the cloud ingress contract: ${parsed.reason}`
    );
  }
  const result = await desktopComponentsSyncService.sync({
    clerkUserId: null,
    ...scope,
    payload: parsed.payload,
  });
  if (!result.ok) {
    throw new Error(`${machineName}: component sync refused: ${result.error}`);
  }
}

async function ingestGenerations(
  scope: IngestScope,
  generations: AgentComponentInvocationCompleteGeneration[],
  machineName: string
): Promise<void> {
  for (const generation of generations) {
    for (const part of prepareAgentComponentInvocationSyncParts(generation)) {
      const result = await desktopAgentComponentInvocationsSyncService.sync({
        clerkUserId: null,
        ...scope,
        part,
      });
      if (
        !(
          result.ok &&
          result.value.accepted &&
          result.value.state === AgentComponentInvocationSyncAckState.Activated
        )
      ) {
        throw new Error(
          `${machineName}: invocation part ${part.partIndex} of ${part.externalSessionId} was not activated: ${JSON.stringify(result)}`
        );
      }
    }
  }
}

function component(
  componentKind: AgentComponentKind,
  componentKey: string
): SyncedComponent {
  return {
    externalId: `${componentKind}:${componentKey}`,
    componentKind,
    componentKey,
    name: componentKey,
    harness: "claude",
    firstSeenAt: SESSION_STARTED_AT,
    lastSeenAt: SESSION_UPDATED_AT,
  };
}

function generation(
  externalSessionId: string,
  items: AgentComponentInvocationSyncItem[]
): AgentComponentInvocationCompleteGeneration {
  return {
    externalSessionId,
    externalGenerationId: computeAgentComponentInvocationGenerationId(
      externalSessionId,
      items
    ),
    sourceUpdatedAt: SOURCE_UPDATED_AT,
    dataRevision: 1,
    sourceSequence: 1,
    items,
  };
}

function item(
  externalInvocationId: string,
  sourceSessionId: string,
  kind: AgentComponentInvocationKind,
  componentKey: string,
  sequence: number
): AgentComponentInvocationSyncItem {
  return {
    externalInvocationId,
    sourceSessionId,
    kind,
    componentKey,
    relationship: AgentComponentInvocationRelationship.Direct,
    invokedAt: INVOKED_AT,
    sequence,
    anchor: {
      kind: AgentComponentInvocationAnchorKind.Event,
      eventId: `${externalInvocationId}-event`,
    },
    status: AgentComponentInvocationAttributionStatus.Unresolved,
    evidenceClass: AgentComponentInvocationEvidenceClass.None,
  };
}
