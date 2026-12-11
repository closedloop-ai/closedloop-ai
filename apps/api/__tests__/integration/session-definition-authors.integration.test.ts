import { usageScopeHashForContent } from "@repo/api/src/agent-component-usage-scope";
import {
  AgentComponentKind,
  Harness,
} from "@repo/api/src/types/agent-component";
import { AGENT_COMPONENT_SYNC_SCHEMA_VERSION } from "@repo/api/src/types/agent-component-sync-schema-version";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { agentComponentsService } from "@/app/agent-components/service";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { desktopComponentsSyncService } from "@/app/desktop/components/sync/service";
import {
  desktopAgentComponentsPayloadSchema,
  parseDesktopAgentSessionsPayload,
} from "@/lib/desktop-agent-sessions-schema";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "../utils/db-helpers";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const KIND = AgentComponentKind.Skill;
const KEY = "release-notes";
const CONTENT = "---\nname: release-notes\n---\nWrite the notes.\n";
const OTHER_CONTENT = "---\nname: release-notes\n---\nWrite other notes.\n";
const SESSION_AT = "2026-11-17T10:00:00.000Z";
const WRITER_WROTE_AT = "2026-11-17T09:00:00.000Z";
const COPIER_WROTE_AT = "2026-11-17T09:30:00.000Z";

function createComputeTarget(organizationId: string, userId: string) {
  return withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId,
        machineName: "iss14348-machine",
        platform: "darwin",
      },
      select: { id: true },
    })
  );
}

function definitionHashOf(content: string): string {
  const hash = usageScopeHashForContent(content, KIND);
  if (hash === null) {
    throw new Error("fixture content has no definition hash");
  }
  return hash;
}

async function syncComponent(input: {
  organizationId: string;
  userId: string;
  computeTargetId: string;
}) {
  const result = await desktopComponentsSyncService.sync({
    clerkUserId: null,
    ...input,
    payload: desktopAgentComponentsPayloadSchema.parse({
      schemaVersion: AGENT_COMPONENT_SYNC_SCHEMA_VERSION,
      batchId: crypto.randomUUID(),
      syncMode: AgentSessionSyncMode.Incremental,
      componentCount: 1,
      components: [
        {
          externalId: `${KIND}::${KEY}`,
          componentKind: KIND,
          harness: Harness.Claude,
          name: KEY,
          componentKey: KEY,
          content: CONTENT,
          contentHash: "c".repeat(64),
          installPath: `.claude/skills/${KEY}/SKILL.md`,
          firstSeenAt: SESSION_AT,
          lastSeenAt: SESSION_AT,
          scannedAt: SESSION_AT,
        },
      ],
    }),
  });
  if (!result.ok) {
    throw new Error("component sync was refused");
  }
}

async function syncSession(
  input: { organizationId: string; userId: string; computeTargetId: string },
  externalSessionId: string,
  extras: Partial<SyncedAgentSession>
) {
  const session: SyncedAgentSession = {
    externalSessionId,
    name: externalSessionId,
    status: SESSION_STATUS.INACTIVE,
    harness: Harness.Claude,
    startedAt: SESSION_AT,
    updatedAt: SESSION_AT,
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...extras,
  };
  const parsed = parseDesktopAgentSessionsPayload({
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: crypto.randomUUID(),
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [session],
  });
  if (!parsed.ok) {
    throw new Error(`payload rejected: ${parsed.reason}`);
  }
  await agentSessionsService.upsertSessions(input, parsed.payload);
}

describeIfDb("session definition authors (ISS-14348, real Postgres)", () => {
  const committedOrganizations = createCommittedTestOrganizationTracker();

  afterEach(() => committedOrganizations.cleanup());

  it("names the owner of the session that first wrote the exact content, and nobody for a later copy, a mismatch, an old payload or another org", async () => {
    await committedOrganizations.run(async () => {
      const organizationId = await committedOrganizations.create();
      const otherOrganizationId = await committedOrganizations.create();
      const writer = await createTestUser(organizationId, {
        firstName: "Exact",
        lastName: "Writer",
      });
      const mismatched = await createTestUser(organizationId, {
        firstName: "Mismatched",
        lastName: "Writer",
      });
      const oldDesktop = await createTestUser(organizationId, {
        firstName: "Old",
        lastName: "Desktop",
      });
      const copier = await createTestUser(organizationId, {
        firstName: "Later",
        lastName: "Copier",
      });
      const foreign = await createTestUser(otherOrganizationId, {
        firstName: "Foreign",
        lastName: "Writer",
      });
      const exactHash = definitionHashOf(CONTENT);

      const writerTarget = await createComputeTarget(organizationId, writer.id);
      const writerInput = {
        organizationId,
        userId: writer.id,
        computeTargetId: writerTarget.id,
      };
      await syncComponent(writerInput);
      await syncSession(writerInput, "exact", {
        definitionWriteHashes: [exactHash],
        definitionWriteTimes: { [exactHash]: WRITER_WROTE_AT },
      });

      const others: [typeof writer, Partial<SyncedAgentSession>][] = [
        [
          mismatched,
          { definitionWriteHashes: [definitionHashOf(OTHER_CONTENT)] },
        ],
        [oldDesktop, {}],
        [
          copier,
          {
            definitionWriteHashes: [exactHash],
            definitionWriteTimes: { [exactHash]: COPIER_WROTE_AT },
          },
        ],
      ];
      for (const [user, extras] of others) {
        const target = await createComputeTarget(organizationId, user.id);
        await syncSession(
          { organizationId, userId: user.id, computeTargetId: target.id },
          `session-${user.id}`,
          extras
        );
      }
      const foreignTarget = await createComputeTarget(
        otherOrganizationId,
        foreign.id
      );
      await syncSession(
        {
          organizationId: otherOrganizationId,
          userId: foreign.id,
          computeTargetId: foreignTarget.id,
        },
        "foreign",
        { definitionWriteHashes: [exactHash] }
      );

      const detail = await agentComponentsService.getDetailForOrg(
        organizationId,
        `${KIND}::${KEY}`
      );

      expect(detail?.collaborators).toEqual(["Exact Writer"]);

      const storedWriterTime = () =>
        withDb((db) =>
          db.sessionDefinitionWrite.findFirstOrThrow({
            where: {
              organizationId,
              definitionHash: exactHash,
              session: { externalSessionId: "exact" },
            },
            select: { writtenAt: true },
          })
        );
      expect((await storedWriterTime()).writtenAt?.toISOString()).toBe(
        WRITER_WROTE_AT
      );
      await syncSession(writerInput, "exact", {
        definitionWriteHashes: [exactHash],
        definitionWriteTimes: { [exactHash]: COPIER_WROTE_AT },
      });
      expect((await storedWriterTime()).writtenAt?.toISOString()).toBe(
        WRITER_WROTE_AT
      );
      const earlier = "2026-11-17T08:00:00.000Z";
      await syncSession(writerInput, "exact", {
        definitionWriteHashes: [exactHash],
        definitionWriteTimes: { [exactHash]: earlier },
      });
      expect((await storedWriterTime()).writtenAt?.toISOString()).toBe(earlier);
    });
  });

  it("keeps one row per session and hash across resyncs, and cascades a session delete", async () => {
    await committedOrganizations.run(async () => {
      const organizationId = await committedOrganizations.create();
      const writer = await createTestUser(organizationId, {
        firstName: "Repeat",
        lastName: "Writer",
      });
      const target = await createComputeTarget(organizationId, writer.id);
      const input = {
        organizationId,
        userId: writer.id,
        computeTargetId: target.id,
      };
      const exactHash = definitionHashOf(CONTENT);
      const rowsForSession = () =>
        withDb((db) =>
          db.sessionDefinitionWrite.count({
            where: {
              organizationId,
              session: { externalSessionId: "repeat" },
            },
          })
        );

      await syncSession(input, "repeat", {
        definitionWriteHashes: [exactHash],
      });
      await syncSession(input, "repeat", {
        definitionWriteHashes: [exactHash],
      });
      expect(await rowsForSession()).toBe(1);

      await withDb((db) =>
        db.artifact.deleteMany({
          where: {
            organizationId,
            session: { externalSessionId: "repeat" },
          },
        })
      );
      expect(
        await withDb((db) =>
          db.sessionDefinitionWrite.count({ where: { organizationId } })
        )
      ).toBe(0);
    });
  });
});
