import { Status } from "@repo/api/src/types/result";
import {
  SESSION_MESH_NO_REPOSITORY,
  SessionMeshPublishOrigin,
  SessionMeshRecipientOutcome,
  SessionMeshRecipientPresence,
  SessionMeshRecipientWake,
  sessionMeshPresenceValidator,
  sessionMeshPublishValidator,
} from "@repo/api/src/types/session-mesh";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { sessionMeshService } from "./service";

const organizations = createCommittedTestOrganizationTracker();
const SENDER_REPOSITORY = "github.com/mesh-direct/sender";
const OTHER_REPOSITORY = "github.com/mesh-direct/other";
const SENDER = "claude:sender";
const NAMED_OTHER_REPOSITORY = "claude:named-other-repository";
const NAMED_SAME_REPOSITORY = "claude:named-same-repository";
const BYSTANDER_OTHER_REPOSITORY = "claude:bystander-other-repository";
const BYSTANDER_SAME_REPOSITORY = "claude:bystander-same-repository";
const SHARED_PATHS = ["src/shared.ts"];
const FAMILY_SUBAGENT = /^claude:family-sub-[12]$/;

type World = {
  organizationId: string;
  senderUserId: string;
  peerUserId: string;
};

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14107 direct messages across repositories",
  () => {
    afterEach(async () => {
      await organizations.cleanup();
    });

    it("AC-1 AC-11 delivers a named message to a session in another repository, and its inbox returns it", async () => {
      const world = await seedWorld();

      const published = await publish(world, "direct-1", [
        NAMED_OTHER_REPOSITORY,
        NAMED_SAME_REPOSITORY,
      ]);

      expect(published.deliveries).toBe(2);
      expect(await inboxSummaries(world, NAMED_OTHER_REPOSITORY)).toEqual([
        "direct-1",
      ]);
      expect(await inboxSummaries(world, NAMED_SAME_REPOSITORY)).toEqual([
        "direct-1",
      ]);
      expect(await inboxSummaries(world, BYSTANDER_OTHER_REPOSITORY)).toEqual(
        []
      );
      expect(await inboxSummaries(world, BYSTANDER_SAME_REPOSITORY)).toEqual(
        []
      );
    });

    it("AC-3 reports each named recipient's outcome and the delivery count", async () => {
      const world = await seedWorld();

      const published = await publish(world, "direct-2", [
        NAMED_OTHER_REPOSITORY,
        "claude:nobody",
      ]);

      expect(published.deliveries).toBe(1);
      expect(published.recipients).toMatchObject([
        {
          agentId: NAMED_OTHER_REPOSITORY,
          outcome: SessionMeshRecipientOutcome.Queued,
          presence: SessionMeshRecipientPresence.Live,
        },
        {
          agentId: "claude:nobody",
          outcome: SessionMeshRecipientOutcome.UnknownAgent,
        },
      ]);
    });

    it("AC-13 queues for a named session in another repository whose presence expired, and reports it as not live", async () => {
      const world = await seedWorld();
      const expiredAt = new Date(Date.now() - 7 * 86_400_000);
      await withDb((db) =>
        db.sessionMeshPresence.updateMany({
          where: {
            organizationId: world.organizationId,
            agentId: NAMED_OTHER_REPOSITORY,
          },
          data: { expiresAt: expiredAt },
        })
      );

      const published = await publish(world, "direct-expired", [
        NAMED_OTHER_REPOSITORY,
        NAMED_SAME_REPOSITORY,
      ]);

      expect(published.recipients).toMatchObject([
        {
          agentId: NAMED_OTHER_REPOSITORY,
          outcome: SessionMeshRecipientOutcome.Queued,
          presence: SessionMeshRecipientPresence.Expired,
          expiresAt: expiredAt.toISOString(),
        },
        {
          agentId: NAMED_SAME_REPOSITORY,
          outcome: SessionMeshRecipientOutcome.Queued,
          presence: SessionMeshRecipientPresence.Live,
        },
      ]);
      expect(await inboxSummaries(world, NAMED_OTHER_REPOSITORY)).toEqual([
        "direct-expired",
      ]);
    });

    it("AC-12 returns the first publish's outcomes and count when the same key is sent again", async () => {
      const world = await seedWorld();
      const first = await publish(world, "direct-replayed", [
        NAMED_OTHER_REPOSITORY,
        "claude:nobody",
      ]);

      const replay = await publish(world, "direct-replayed", [
        NAMED_OTHER_REPOSITORY,
        "claude:nobody",
      ]);

      expect(first.idempotent).toBe(false);
      expect(replay).toMatchObject({
        idempotent: true,
        deliveries: first.deliveries,
        recipients: first.recipients,
      });
      expect(replay.message.id).toBe(first.message.id);
      expect(await inboxSummaries(world, NAMED_OTHER_REPOSITORY)).toEqual([
        "direct-replayed",
      ]);
    });

    it("AC-14 refuses the same key from another session of the same user, and leaves the first message as it was", async () => {
      const world = await seedWorld();
      await register(
        world,
        world.senderUserId,
        "claude:sender-second-session",
        SENDER_REPOSITORY
      );
      await publish(world, "shared-key", [NAMED_OTHER_REPOSITORY]);

      const second = await sessionMeshService.publish({
        organizationId: world.organizationId,
        userId: world.senderUserId,
        message: publication("claude:sender-second-session", "shared-key", [
          NAMED_SAME_REPOSITORY,
        ]),
      });

      expect(second).toEqual({ ok: false, error: Status.Conflict });
      expect(await inboxSummaries(world, NAMED_OTHER_REPOSITORY)).toEqual([
        "shared-key",
      ]);
      expect(await inboxSummaries(world, NAMED_SAME_REPOSITORY)).toEqual([]);
      expect(
        await withDb((db) =>
          db.sessionMeshMessage.findMany({
            where: {
              organizationId: world.organizationId,
              idempotencyKey: "shared-key",
            },
            select: { authorAgentId: true, recipientAgentIds: true },
          })
        )
      ).toEqual([
        { authorAgentId: SENDER, recipientAgentIds: [NAMED_OTHER_REPOSITORY] },
      ]);
    });

    it("AC-26 delivers a named message to a session whose user muted the sender's repository, and still withholds a relevance-routed one", async () => {
      const world = await seedWorld();
      await sessionMeshService.upsertSubscription({
        organizationId: world.organizationId,
        userId: world.peerUserId,
        repository: SENDER_REPOSITORY,
        muted: true,
        digestOnly: false,
      });

      const named = await publish(world, "named-through-mute", [
        NAMED_SAME_REPOSITORY,
      ]);
      const routed = await publish(world, "routed-into-mute", []);

      expect(named.recipients).toMatchObject([
        {
          agentId: NAMED_SAME_REPOSITORY,
          outcome: SessionMeshRecipientOutcome.Queued,
        },
      ]);
      expect(routed.deliveries).toBe(0);
      expect(await inboxSummaries(world, NAMED_SAME_REPOSITORY)).toEqual([
        "named-through-mute",
      ]);
      expect(await inboxSummaries(world, BYSTANDER_SAME_REPOSITORY)).toEqual(
        []
      );
    });

    it("AC-23 AC-24 keeps a session's automatic traffic out of its own user's other session, and delivers what that session sends it by name", async () => {
      const world = await seedWorld();
      const mine = "claude:sender-second-session";
      await register(world, world.senderUserId, mine, SENDER_REPOSITORY);
      const myInbox = async () =>
        (
          await sessionMeshService.inbox({
            organizationId: world.organizationId,
            userId: world.senderUserId,
            agentId: mine,
          })
        ).map((delivery) => delivery.message.summary);

      const automatic = await sessionMeshService.publish({
        organizationId: world.organizationId,
        userId: world.senderUserId,
        message: sessionMeshPublishValidator.parse({
          authorAgentId: SENDER,
          idempotencyKey: "automatic-start",
          kind: "work_started",
          workspace: {
            repository: SENDER_REPOSITORY,
            revision: "sha-1",
            paths: SHARED_PATHS,
          },
          summary: "automatic-start",
        }),
      });
      expect(automatic.ok && automatic.value.deliveries).toBe(2);
      expect(await myInbox()).toEqual([]);
      expect(await inboxSummaries(world, BYSTANDER_SAME_REPOSITORY)).toEqual([
        "automatic-start",
      ]);

      const direct = await publish(world, "to-my-other-session", [mine]);

      expect(direct.recipients).toMatchObject([
        { agentId: mine, outcome: SessionMeshRecipientOutcome.Queued },
      ]);
      expect(await myInbox()).toEqual(["to-my-other-session"]);
    });

    it("AC-29 AC-28 returns a message addressed by name before an older relevance-routed one, and gives it a day to the routed one's hour", async () => {
      const world = await seedWorld();
      await publish(world, "routed-first", []);
      const named = await publish(world, "named-later", [
        NAMED_SAME_REPOSITORY,
      ]);

      expect(await inboxSummaries(world, NAMED_SAME_REPOSITORY)).toEqual([
        "named-later",
        "routed-first",
      ]);
      expect(named.recipients?.[0]?.lastSeenAt).toEqual(expect.any(String));
      const lifetimes = await withDb((db) =>
        db.sessionMeshMessage.findMany({
          where: { organizationId: world.organizationId },
          select: { summary: true, createdAt: true, expiresAt: true },
        })
      );
      expect(
        Object.fromEntries(
          lifetimes.map((row) => [
            row.summary,
            Math.round(
              (row.expiresAt.getTime() - row.createdAt.getTime()) / 3_600_000
            ),
          ])
        )
      ).toEqual({ "named-later": 24, "routed-first": 1 });
    });

    it("AC-30 delivers by name to and from a session outside any repository, and routes nothing between two such sessions", async () => {
      const world = await seedWorld();
      const plain = "claude:plain-directory";
      const otherPlain = "claude:other-plain-directory";
      await register(
        world,
        world.senderUserId,
        plain,
        SESSION_MESH_NO_REPOSITORY
      );
      await register(
        world,
        world.peerUserId,
        otherPlain,
        SESSION_MESH_NO_REPOSITORY
      );
      const fromPlain = (summary: string, recipientAgentIds: string[]) =>
        sessionMeshService.publish({
          organizationId: world.organizationId,
          userId: world.senderUserId,
          message: sessionMeshPublishValidator.parse({
            authorAgentId: plain,
            idempotencyKey: summary,
            kind: "request",
            recipientAgentIds,
            workspace: {
              repository: SESSION_MESH_NO_REPOSITORY,
              revision: SESSION_MESH_NO_REPOSITORY,
              paths: SHARED_PATHS,
            },
            summary,
            origin: SessionMeshPublishOrigin.Command,
          }),
        });

      const routed = await fromPlain("plain-routed", []);
      const named = await fromPlain("plain-named", [NAMED_OTHER_REPOSITORY]);
      await publish(world, "to-plain", [otherPlain]);

      expect(routed.ok && routed.value.deliveries).toBe(0);
      expect(named.ok && named.value.deliveries).toBe(1);
      expect(await inboxSummaries(world, NAMED_OTHER_REPOSITORY)).toEqual([
        "plain-named",
      ]);
      expect(await inboxSummaries(world, otherPlain)).toEqual(["to-plain"]);
      expect(
        (
          await sessionMeshService.rosterPage(
            world.organizationId,
            {},
            undefined,
            world.peerUserId
          )
        ).agents
          .map((agent) => agent.agentId)
          .filter((agentId) => agentId === plain || agentId === otherPlain)
          .sort()
      ).toEqual([otherPlain, plain].sort());
    });

    it("AC-33 shows another user a session with its subagent count, its own user every row, and keeps a subagent addressable by name", async () => {
      const world = await seedWorld();
      const family = async (agentId: string, sessionId: string) => {
        const result = await sessionMeshService.upsertPresence({
          organizationId: world.organizationId,
          userId: world.senderUserId,
          presence: sessionMeshPresenceValidator.parse({
            agentId,
            harness: "claude",
            workspace: { repository: OTHER_REPOSITORY, revision: "sha-1" },
            lineage: { sessionId },
          }),
        });
        expect(result.ok).toBe(true);
      };
      await family("claude:orchestrator", "orchestrator");
      await family("claude:sub-1", "orchestrator");
      await family("claude:sub-2", "orchestrator");
      await family("claude:orphan-sub", "ended-parent");
      const roster = async (viewerUserId: string) =>
        (
          await sessionMeshService.rosterPage(
            world.organizationId,
            { repository: OTHER_REPOSITORY },
            undefined,
            viewerUserId
          )
        ).agents
          .filter((agent) => agent.user.id === world.senderUserId)
          .map((agent) => [
            agent.agentId,
            "subagents" in agent ? agent.subagents : undefined,
          ]);

      expect(await roster(world.peerUserId)).toEqual([
        ["claude:orchestrator", 2],
        ["claude:orphan-sub", undefined],
      ]);
      expect(await roster(world.senderUserId)).toEqual([
        ["claude:orchestrator", 2],
        ["claude:orphan-sub", undefined],
        ["claude:sub-1", undefined],
        ["claude:sub-2", undefined],
      ]);
      const toSubagent = await sessionMeshService.publish({
        organizationId: world.organizationId,
        userId: world.peerUserId,
        message: publication(NAMED_OTHER_REPOSITORY, "to-a-subagent", [
          "claude:sub-1",
        ]),
      });
      expect(toSubagent.ok && toSubagent.value.recipients).toMatchObject([
        {
          agentId: "claude:sub-1",
          outcome: SessionMeshRecipientOutcome.Queued,
        },
      ]);
    });

    it("AC-34 delivers a relevance-routed message once to a session whose subagents overlap, and to a subagent whose parent is gone", async () => {
      const world = await seedWorld();
      const member = async (
        agentId: string,
        sessionId: string,
        paths: string[]
      ) => {
        const result = await sessionMeshService.upsertPresence({
          organizationId: world.organizationId,
          userId: world.peerUserId,
          presence: sessionMeshPresenceValidator.parse({
            agentId,
            harness: "claude",
            workspace: {
              repository: SENDER_REPOSITORY,
              revision: "sha-1",
              paths,
            },
            lineage: { sessionId },
          }),
        });
        expect(result.ok).toBe(true);
      };
      await member("claude:family", "family", []);
      await member("claude:family-sub-1", "family", SHARED_PATHS);
      await member("claude:family-sub-2", "family", SHARED_PATHS);
      await member("claude:orphan-sub", "ended-parent", SHARED_PATHS);

      const published = await publish(world, "routed-to-a-family", []);

      const rows = await withDb((db) =>
        db.sessionMeshDelivery.findMany({
          where: { messageId: published.message.id },
          select: { recipientAgentId: true, relevance: true },
          orderBy: { recipientAgentId: "asc" },
        })
      );
      expect(rows.map((row) => row.recipientAgentId)).toEqual([
        BYSTANDER_SAME_REPOSITORY,
        "claude:family",
        NAMED_SAME_REPOSITORY,
        "claude:orphan-sub",
      ]);
      expect(rows[1]?.relevance).toMatchObject({
        rank: "overlap",
        familyAgentId: expect.stringMatching(FAMILY_SUBAGENT),
      });
    });

    it("AC-35 AC-39 marks a wake only for the sender's own wakeable session, and the heartbeat's read returns that message to that user alone", async () => {
      const world = await seedWorld();
      const wakeable = async (userId: string, agentId: string) => {
        const result = await sessionMeshService.upsertPresence({
          organizationId: world.organizationId,
          userId,
          presence: sessionMeshPresenceValidator.parse({
            agentId,
            harness: "claude",
            workspace: { repository: OTHER_REPOSITORY, revision: "sha-1" },
            context: { betweenTurns: true, wakeable: true },
          }),
        });
        expect(result.ok).toBe(true);
      };
      await wakeable(world.senderUserId, "claude:my-idle-session");
      await wakeable(world.peerUserId, NAMED_OTHER_REPOSITORY);
      const pending = (userId: string) =>
        sessionMeshService.pendingWakes({
          organizationId: world.organizationId,
          userId,
          agentIds: ["claude:my-idle-session", NAMED_OTHER_REPOSITORY],
        });

      const automatic = await sessionMeshService.publish({
        organizationId: world.organizationId,
        userId: world.senderUserId,
        message: {
          ...publication(SENDER, "automatic-by-name", [
            "claude:my-idle-session",
          ]),
          origin: undefined,
        },
      });
      const afterAutomatic = await pending(world.senderUserId);
      const published = await publish(world, "wake-me", [
        "claude:my-idle-session",
        NAMED_OTHER_REPOSITORY,
      ]);

      expect(automatic.ok).toBe(true);
      expect(afterAutomatic).toEqual([]);
      expect(published.recipients).toMatchObject([
        {
          agentId: "claude:my-idle-session",
          outcome: SessionMeshRecipientOutcome.Queued,
          wake: SessionMeshRecipientWake.IdleWake,
        },
        {
          agentId: NAMED_OTHER_REPOSITORY,
          outcome: SessionMeshRecipientOutcome.Queued,
          wake: SessionMeshRecipientWake.NextTurn,
        },
      ]);
      expect(await pending(world.senderUserId)).toEqual([
        {
          agentId: "claude:my-idle-session",
          messageIds: [published.message.id],
        },
      ]);
      expect(await pending(world.peerUserId)).toEqual([]);
    });

    it("never relevance-routes a message to the author's own session family, from the parent or from a subagent, and still reaches the same user's other session", async () => {
      const world = await seedWorld();
      const mine = async (agentId: string, sessionId: string) => {
        const result = await sessionMeshService.upsertPresence({
          organizationId: world.organizationId,
          userId: world.senderUserId,
          presence: sessionMeshPresenceValidator.parse({
            agentId,
            harness: "claude",
            workspace: {
              repository: SENDER_REPOSITORY,
              revision: "sha-1",
              paths: SHARED_PATHS,
            },
            lineage: { sessionId },
          }),
        });
        expect(result.ok).toBe(true);
      };
      await mine("claude:orchestrator", "orchestrator");
      await mine("claude:orchestrator-sub-1", "orchestrator");
      await mine("claude:orchestrator-sub-2", "orchestrator");
      await mine("claude:my-other-session", "my-other-session");
      const ownRecipients = async (authorAgentId: string, summary: string) => {
        const result = await sessionMeshService.publish({
          organizationId: world.organizationId,
          userId: world.senderUserId,
          message: publication(authorAgentId, summary, []),
        });
        if (!result.ok) {
          throw new Error("ISS-14107 family publish was refused");
        }
        const rows = await withDb((db) =>
          db.sessionMeshDelivery.findMany({
            where: {
              messageId: result.value.message.id,
              recipientUserId: world.senderUserId,
            },
            select: { recipientAgentId: true },
            orderBy: { recipientAgentId: "asc" },
          })
        );
        return rows.map((row) => row.recipientAgentId);
      };

      expect(
        await ownRecipients("claude:orchestrator", "from-the-parent")
      ).toEqual(["claude:my-other-session", SENDER]);
      expect(
        await ownRecipients("claude:orchestrator-sub-1", "from-a-subagent")
      ).toEqual(["claude:my-other-session", SENDER]);
    });

    it("AC-2 routes a message with no named recipient only within the sender's repository", async () => {
      const world = await seedWorld();

      const published = await publish(world, "relevance-1", []);

      expect(published.deliveries).toBe(2);
      expect(await inboxSummaries(world, BYSTANDER_SAME_REPOSITORY)).toEqual([
        "relevance-1",
      ]);
      expect(await inboxSummaries(world, NAMED_SAME_REPOSITORY)).toEqual([
        "relevance-1",
      ]);
      expect(await inboxSummaries(world, NAMED_OTHER_REPOSITORY)).toEqual([]);
      expect(await inboxSummaries(world, BYSTANDER_OTHER_REPOSITORY)).toEqual(
        []
      );
    });

    it("AC-8 pages the inbox past 200 pending messages without repeating or dropping one", async () => {
      const world = await seedWorld();
      const sent: string[] = [];
      for (let index = 0; index < 205; index += 1) {
        const summary = `page-${String(index).padStart(3, "0")}`;
        sent.push(summary);
        await publish(world, summary, [NAMED_OTHER_REPOSITORY]);
      }
      const read = (cursor?: string) =>
        sessionMeshService.inboxPage({
          organizationId: world.organizationId,
          userId: world.peerUserId,
          agentId: NAMED_OTHER_REPOSITORY,
          cursor,
        });

      const first = await read();
      const second = await read(first.nextCursor);

      expect(first.messages).toHaveLength(200);
      expect(first.nextCursor).toBe(`d:${first.messages.at(-1)?.id}`);
      expect(second.nextCursor).toBeUndefined();
      expect(
        [...first.messages, ...second.messages]
          .map((delivery) => delivery.message.summary)
          .sort()
      ).toEqual(sent);
    });

    it("does not deliver a named message to a session in another organization", async () => {
      const world = await seedWorld();
      const foreign = await seedWorld();

      const published = await publish(world, "direct-3", [
        NAMED_OTHER_REPOSITORY,
      ]);

      expect(published.recipients).toMatchObject([
        {
          agentId: NAMED_OTHER_REPOSITORY,
          outcome: SessionMeshRecipientOutcome.Queued,
          presence: SessionMeshRecipientPresence.Live,
        },
      ]);
      expect(await inboxSummaries(world, NAMED_OTHER_REPOSITORY)).toEqual([
        "direct-3",
      ]);
      expect(published.deliveries).toBe(1);
      expect(await inboxSummaries(foreign, NAMED_OTHER_REPOSITORY)).toEqual([]);
      expect(
        await withDb((db) =>
          db.sessionMeshDelivery.count({
            where: { recipientUserId: foreign.peerUserId },
          })
        )
      ).toBe(0);
    });
  }
);

async function seedWorld(): Promise<World> {
  const organizationId = await organizations.create();
  const sender = await createTestUser(organizationId);
  const peer = await createTestUser(organizationId);
  const world = {
    organizationId,
    senderUserId: sender.id,
    peerUserId: peer.id,
  };
  await register(world, sender.id, SENDER, SENDER_REPOSITORY);
  await register(world, peer.id, NAMED_OTHER_REPOSITORY, OTHER_REPOSITORY);
  await register(world, peer.id, BYSTANDER_OTHER_REPOSITORY, OTHER_REPOSITORY);
  await register(world, peer.id, NAMED_SAME_REPOSITORY, SENDER_REPOSITORY);
  await register(world, peer.id, BYSTANDER_SAME_REPOSITORY, SENDER_REPOSITORY);
  return world;
}

async function register(
  world: World,
  userId: string,
  agentId: string,
  repository: string
) {
  const result = await sessionMeshService.upsertPresence({
    organizationId: world.organizationId,
    userId,
    presence: sessionMeshPresenceValidator.parse({
      agentId,
      harness: "claude",
      workspace: { repository, revision: "sha-1", paths: SHARED_PATHS },
    }),
  });
  if (!result.ok) {
    throw new Error("Failed to seed the ISS-14107 mesh presence");
  }
}

async function publish(
  world: World,
  summary: string,
  recipientAgentIds: string[]
) {
  const result = await sessionMeshService.publish({
    organizationId: world.organizationId,
    userId: world.senderUserId,
    message: publication(SENDER, summary, recipientAgentIds),
  });
  if (!result.ok) {
    throw new Error("ISS-14107 publish was refused");
  }
  return result.value;
}

async function inboxSummaries(world: World, agentId: string) {
  const page = await sessionMeshService.inbox({
    organizationId: world.organizationId,
    userId: world.peerUserId,
    agentId,
  });
  return page.map((delivery) => delivery.message.summary);
}

function publication(
  authorAgentId: string,
  summary: string,
  recipientAgentIds: string[]
) {
  return sessionMeshPublishValidator.parse({
    authorAgentId,
    idempotencyKey: summary,
    kind: "request",
    recipientAgentIds,
    workspace: {
      repository: SENDER_REPOSITORY,
      revision: "sha-1",
      paths: SHARED_PATHS,
    },
    summary,
    strictReplay: true,
    origin: SessionMeshPublishOrigin.Command,
  });
}
