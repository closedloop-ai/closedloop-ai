import { randomUUID } from "node:crypto";
import {
  computeDefinitionHash,
  NORMALIZER_CONTRACT_VERSION,
} from "@repo/api/src/definition-fingerprint";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import {
  AgentComponentInvocationKind,
  AgentComponentInvocationSyncAckState,
  type AgentComponentInvocationSyncItem,
  AgentComponentInvocationSyncRejectReason,
} from "@repo/api/src/types/agent-component-invocation";
import { CURRENT_DATA_REVISION_POLICY_PAIR } from "@repo/api/src/types/data-revision-policy-pairs";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildItem,
  buildPart,
  EXTERNAL_SESSION_ID,
} from "@/__tests__/support/agent-sessions/service/component-invocations.test-db";
import { agentComponentInvocationsService } from "@/app/agent-sessions/service/component-invocations";

const hasDatabase = Boolean(keys().DATABASE_URL);

const ORG_ID = randomUUID();
const USER_ID = randomUUID();
const COMPUTE_TARGET_ID = randomUUID();
const SESSION_ID = randomUUID();

const { base: BASE, attribution: ATTRIBUTION } =
  CURRENT_DATA_REVISION_POLICY_PAIR;
const DEFINITION = "# Run\n\nLaunch the branch for ACME-2180.\n";
const ORIGINAL_DEFINITION = "# Run\n\nLaunch the branch for FEA-2180.\n";

function skillItem(
  content: string,
  hashedContent: string
): AgentComponentInvocationSyncItem {
  return buildItem({
    externalInvocationId: "skill-run",
    kind: AgentComponentInvocationKind.Skill,
    componentKey: "run",
    sequence: 0,
    definitionContent: content,
    definitionHash: computeDefinitionHash({
      frontmatter: "",
      body: hashedContent,
      kind: AgentComponentKind.Skill,
    }).definitionHash,
    normalizerContractVersion: NORMALIZER_CONTRACT_VERSION,
  });
}

function itemsFor(revision: number): AgentComponentInvocationSyncItem[] {
  const items = [
    skillItem(DEFINITION, DEFINITION),
    buildItem({ externalInvocationId: "tool-read", sequence: 1 }),
  ];
  if (revision === ATTRIBUTION) {
    items.push(buildItem({ externalInvocationId: "tool-claim", sequence: 2 }));
  }
  return items;
}

function sendAt(
  minute: number,
  revision: number,
  allItems = itemsFor(revision)
) {
  const part = buildPart({
    allItems,
    dataRevision: revision,
    sourceUpdatedAt: new Date(Date.UTC(2026, 9, 29, 15, minute)).toISOString(),
  });
  return {
    part,
    result: agentComponentInvocationsService.ingestPart({
      organizationId: ORG_ID,
      computeTargetId: COMPUTE_TARGET_ID,
      part,
    }),
  };
}

function readActiveGeneration() {
  return withDb((db) =>
    db.agentComponentInvocationGeneration.findFirst({
      where: { agentSessionId: SESSION_ID, activeAt: { not: null } },
      select: { externalGenerationId: true, dataRevision: true },
    })
  );
}

describe.skipIf(!hasDatabase)(
  "ISS-13319 invocation generations across a parse-policy flip",
  () => {
    beforeAll(async () => {
      await withDb(async (db) => {
        await db.organization.create({
          data: {
            id: ORG_ID,
            clerkId: `clerk_org_${ORG_ID}`,
            name: "ISS-13319 RealDB Org",
            slug: `iss13319-${ORG_ID}`,
          },
          select: { id: true },
        });
        await db.user.create({
          data: {
            id: USER_ID,
            organizationId: ORG_ID,
            clerkId: `clerk_user_${USER_ID}`,
            email: `iss13319-${USER_ID}@example.test`,
          },
          select: { id: true },
        });
        await db.computeTarget.create({
          data: {
            id: COMPUTE_TARGET_ID,
            organizationId: ORG_ID,
            userId: USER_ID,
            machineName: "iss13319-machine",
            platform: "darwin",
          },
          select: { id: true },
        });
        await db.artifact.create({
          data: {
            id: SESSION_ID,
            organizationId: ORG_ID,
            type: "SESSION",
            name: "ISS-13319 session",
            slug: `iss13319-session-${SESSION_ID.slice(0, 8)}`,
            status: "active",
          },
          select: { id: true },
        });
        await db.sessionDetail.create({
          data: {
            artifactId: SESSION_ID,
            organizationId: ORG_ID,
            computeTargetId: COMPUTE_TARGET_ID,
            externalSessionId: EXTERNAL_SESSION_ID,
            harness: "claude",
            sessionStartedAt: new Date("2026-10-29T14:00:00Z"),
            sessionUpdatedAt: new Date("2026-10-29T15:00:00Z"),
            lastActivityAt: new Date("2026-10-29T15:00:00Z"),
          },
          select: { artifactId: true },
        });
      });
    });

    afterAll(async () => {
      await withDb(async (db) => {
        await db.sessionDetail.deleteMany({
          where: { computeTargetId: COMPUTE_TARGET_ID },
        });
        await db.artifact.deleteMany({ where: { organizationId: ORG_ID } });
        await db.computeTarget.deleteMany({
          where: { organizationId: ORG_ID },
        });
        await db.user.deleteMany({ where: { organizationId: ORG_ID } });
        await db.organization.deleteMany({ where: { id: ORG_ID } });
      });
    });

    it("activates each rebuilt generation across off, on, off, on", async () => {
      const revisions = [BASE, ATTRIBUTION, BASE, ATTRIBUTION];
      for (const [minute, revision] of revisions.entries()) {
        const { part, result } = sendAt(minute, revision);
        expect(await result, `send ${minute} at ${revision}`).toEqual({
          ok: true,
          value: { state: AgentComponentInvocationSyncAckState.Activated },
        });
        expect(await readActiveGeneration()).toEqual({
          externalGenerationId: part.externalGenerationId,
          dataRevision: revision,
        });
      }
    });

    it("still refuses a definition hash that is not the fingerprint of its content", async () => {
      const before = await readActiveGeneration();
      const { result } = sendAt(10, BASE, [
        skillItem(DEFINITION, ORIGINAL_DEFINITION),
        buildItem({ externalInvocationId: "tool-read", sequence: 1 }),
      ]);
      expect(await result).toEqual({
        ok: false,
        error: AgentComponentInvocationSyncRejectReason.GenerationConflict,
      });
      expect(await readActiveGeneration()).toEqual(before);
    });
  }
);
