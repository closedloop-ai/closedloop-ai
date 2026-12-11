import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { ProvenanceRelationshipKind } from "@repo/api/src/types/provenance-relationship";
import type { SessionMeshCoordinationEvent } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  branchLaneParticipationKind,
  classifySessionLinkKind,
} from "@/app/agent-sessions/service/provenance-eligibility";
import { reportSessionMeshImpactEvidenceInvalid } from "@/lib/observability/session-mesh-impact-evidence";
import { sessionMeshCoordination } from "./coordination";
import { enqueueMeshCommunication } from "./coordination-enqueue";
import { enrichPendingMeshRecipient } from "./coordination-enrich";
import {
  MESH_COORDINATION_METADATA_KEY,
  MESH_COORDINATION_ORIGIN,
  MeshCoordinationEvidenceKind,
  MeshCoordinationResolution,
} from "./coordination-evidence";
import {
  MeshCoordinationEvidenceError,
  projectMeshCoordinationEvent,
} from "./coordination-projector";
import {
  captureMeshSessionIdentity,
  findMeshSessionArtifact,
} from "./mesh-session-identity";

const db = vi.hoisted(() => ({
  sessionDetail: { findFirst: vi.fn() },
  artifactLink: { upsert: vi.fn() },
  sessionMeshDelivery: { findMany: vi.fn() },
  sessionMeshPresence: { findFirst: vi.fn() },
  sessionMeshCoordinationEvent: {
    createMany: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
    updateMany: vi.fn(),
  },
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
}));
vi.mock("@/lib/observability/session-mesh-impact-evidence", () => ({
  reportSessionMeshImpactEvidenceInvalid: vi.fn(),
}));
vi.mock("@repo/database", async (original) => {
  const actual = await original<object>();
  const run = <T>(fn: (value: typeof db) => T) => Promise.resolve(fn(db));
  return { ...actual, withDb: Object.assign(run, { tx: run }) };
});

const ORG = "0199a1b2-0000-7000-8000-000000000001";
const USER_A = "0199a1b2-0000-7000-8000-000000000002";
const USER_B = "0199a1b2-0000-7000-8000-000000000003";
const SOURCE = "0199a1b2-0000-7000-8000-000000000004";
const TARGET = "0199a1b2-0000-7000-8000-000000000005";
const NOW = new Date("2026-12-04T12:00:00.000Z");

beforeEach(() => {
  db.$executeRaw.mockResolvedValue(1);
  db.$queryRaw.mockResolvedValue([{ acquired: true }]);
  db.sessionMeshCoordinationEvent.updateMany.mockResolvedValue({ count: 1 });
  db.sessionMeshCoordinationEvent.findMany.mockResolvedValue([]);
  db.sessionDetail.findFirst.mockImplementation(({ where }) => {
    if (where.organizationId !== ORG) {
      return null;
    }
    if (
      where.externalSessionId === "session-a" &&
      where.harness === "codex" &&
      where.artifact.createdById === USER_A
    ) {
      return { artifactId: SOURCE };
    }
    if (
      where.externalSessionId === "parent-b" &&
      where.harness === "claude" &&
      where.artifact.createdById === USER_B
    ) {
      return { artifactId: TARGET };
    }
    return null;
  });
  db.artifactLink.upsert.mockResolvedValue({
    id: "link-id",
    organizationId: ORG,
    metadata: { manual: "preserved" },
  });
});

describe("actual Mesh communication → canonical Session relations", () => {
  it("captures a child's parent lineage without guessing an artifact UUID", () => {
    expect(event().recipientIdentity).toMatchObject({
      agentId: "claude:child-b",
      externalSessionId: "parent-b",
      harness: "claude",
    });
  });

  it("projects a directional RELATES_TO link and keeps an existing manual edge untouched", async () => {
    const result = await projectMeshCoordinationEvent(
      db as never,
      event(),
      NOW
    );
    expect(result).toBe(MeshCoordinationResolution.Linked);
    const call = db.artifactLink.upsert.mock.calls[0]?.[0];
    expect(call).toMatchObject({
      where: {
        sourceId_targetId_linkType: {
          sourceId: SOURCE,
          targetId: TARGET,
          linkType: LinkType.RelatesTo,
        },
      },
      update: {},
    });
    expect(call.create.metadata).toHaveProperty(MESH_COORDINATION_METADATA_KEY);
    expect(call.create).not.toHaveProperty("lastContributedAt");
    expect(call.create).not.toHaveProperty("branchParticipation");
    expect(call.create.metadata).not.toHaveProperty("sessionEvidence");
    const classified = {
      linkType: call.create.linkType,
      branchParticipation: null,
      metadata: call.create.metadata,
    };
    expect(branchLaneParticipationKind(classified)).toBeUndefined();
    expect(classifySessionLinkKind(classified)).toBe(
      ProvenanceRelationshipKind.Reference
    );
    expect(db.$executeRaw).not.toHaveBeenCalled();
    expect(db.sessionMeshCoordinationEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sourceArtifactId: SOURCE,
          targetArtifactId: TARGET,
          resolution: MeshCoordinationResolution.Linked,
        }),
      })
    );
  });

  it("keeps reverse communication direction instead of sorting Session IDs", async () => {
    const source = event();
    await projectMeshCoordinationEvent(
      db as never,
      {
        ...source,
        authorUserId: source.recipientUserId,
        authorAgentId: source.recipientAgentId,
        authorIdentity: source.recipientIdentity,
        recipientUserId: source.authorUserId,
        recipientAgentId: source.authorAgentId,
        recipientIdentity: source.authorIdentity,
      },
      NOW
    );
    expect(db.artifactLink.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          sourceId_targetId_linkType: {
            sourceId: TARGET,
            targetId: SOURCE,
            linkType: LinkType.RelatesTo,
          },
        },
      })
    );
  });

  it("updates only Mesh-owned metadata against the current database row", async () => {
    db.artifactLink.upsert.mockResolvedValue({
      id: "link-id",
      organizationId: ORG,
      metadata: {
        human: "keep",
        [MESH_COORDINATION_METADATA_KEY]: {
          origin: MESH_COORDINATION_ORIGIN,
          version: 1,
          firstObservedAt: NOW.toISOString(),
          lastObservedAt: NOW.toISOString(),
        },
      },
    });
    await projectMeshCoordinationEvent(db as never, event(), NOW);
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    const sql = db.$executeRaw.mock.calls[0]?.[0];
    expect(sql.strings.join("")).toContain("jsonb_set(metadata");
    expect(sql.values).toContain(ORG);
  });

  it("leaves missing canonical uploads pending and uses saved identities after presence expires", async () => {
    db.sessionDetail.findFirst.mockResolvedValue(null);
    expect(
      await projectMeshCoordinationEvent(db as never, event(), NOW)
    ).toBeNull();
    expect(db.artifactLink.upsert).not.toHaveBeenCalled();
    expect(db.sessionMeshPresence.findFirst).not.toHaveBeenCalled();
  });

  it("settles children folding into the same canonical Session without a self-edge or endless retry", async () => {
    db.sessionDetail.findFirst.mockResolvedValue({ artifactId: SOURCE });
    expect(await projectMeshCoordinationEvent(db as never, event(), NOW)).toBe(
      MeshCoordinationResolution.SameSession
    );
    expect(db.artifactLink.upsert).not.toHaveBeenCalled();
    expect(db.sessionMeshCoordinationEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          resolvedAt: NOW,
          resolution: MeshCoordinationResolution.SameSession,
          artifactLinkId: null,
        }),
      })
    );
  });

  it("refuses a stored identity claiming a different owner", async () => {
    const record = event();
    record.authorUserId = USER_B;
    await expect(
      projectMeshCoordinationEvent(db as never, record, NOW)
    ).rejects.toBeInstanceOf(MeshCoordinationEvidenceError);
    expect(db.artifactLink.upsert).not.toHaveBeenCalled();
  });

  it("keeps unknown future snapshot versions pending", async () => {
    expect(
      await projectMeshCoordinationEvent(
        db as never,
        { ...event(), authorIdentity: { version: 2 } },
        NOW
      )
    ).toBeNull();
    expect(db.artifactLink.upsert).not.toHaveBeenCalled();
  });

  it("looks up a Session through explicit org/owner/harness/canonical authority", async () => {
    await findMeshSessionArtifact(
      db as never,
      ORG,
      USER_A,
      "codex",
      "session-a"
    );
    expect(db.sessionDetail.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: ORG,
          harness: "codex",
          externalSessionId: "session-a",
          canonicalCopyId: null,
          artifact: expect.objectContaining({
            organizationId: ORG,
            createdById: USER_A,
            type: ArtifactType.Session,
          }),
        }),
      })
    );
  });

  it("captures every member of the existing 200-message ack cap in one durable batch", async () => {
    db.sessionMeshDelivery.findMany.mockResolvedValue(
      Array.from({ length: 200 }, (_, index) => ({
        id: `delivery-${index}`,
        message: {
          id: `message-${index}`,
          authorUserId: USER_A,
          authorAgentId: "codex:session-a",
          authorIdentity: event().authorIdentity,
          lineage: {},
        },
      }))
    );
    db.sessionMeshPresence.findFirst.mockResolvedValue({
      harness: "claude",
      lineage: { sessionId: "parent-b" },
    });
    await enqueueMeshCommunication(db as never, {
      organizationId: ORG,
      userId: USER_B,
      agentId: "claude:child-b",
      deliveryIds: Array.from(
        { length: 200 },
        (_, index) => `delivery-${index}`
      ),
      kind: MeshCoordinationEvidenceKind.Acknowledged,
      observedAt: NOW,
    });
    const captured =
      db.sessionMeshCoordinationEvent.createMany.mock.calls[0]?.[0];
    expect(captured.skipDuplicates).toBe(true);
    expect(captured.data).toHaveLength(200);
    expect(captured.data[199]).toMatchObject({
      recipientIdentity: { externalSessionId: "parent-b" },
      deliveryId: "delivery-199",
    });
    expect(db.sessionMeshDelivery.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: ORG,
          recipientUserId: USER_B,
          recipientAgentId: "claude:child-b",
          acknowledgedAt: { not: null },
        }),
        take: 200,
      })
    );
  });

  it("enriches an unresolved fallback child identity on later authenticated acknowledgement, then resolves late uploads", async () => {
    const pending = event();
    db.sessionMeshDelivery.findMany.mockResolvedValue([
      {
        id: pending.deliveryId,
        message: {
          id: pending.messageId,
          authorUserId: USER_A,
          authorAgentId: pending.authorAgentId,
          authorIdentity: pending.authorIdentity,
          lineage: {},
        },
      },
    ]);
    db.sessionMeshPresence.findFirst.mockResolvedValue(null);
    const input = {
      organizationId: ORG,
      userId: USER_B,
      agentId: pending.recipientAgentId,
      deliveryIds: [pending.deliveryId],
      observedAt: NOW,
    };
    await enqueueMeshCommunication(db as never, {
      ...input,
      kind: MeshCoordinationEvidenceKind.Delivered,
    });
    pending.recipientIdentity =
      db.sessionMeshCoordinationEvent.createMany.mock.calls[0]?.[0].data[0].recipientIdentity;
    expect(pending.recipientIdentity).toMatchObject({
      externalSessionId: "child-b",
    });
    expect(
      await projectMeshCoordinationEvent(db as never, pending, NOW)
    ).toBeNull();
    db.sessionMeshCoordinationEvent.findMany.mockResolvedValue([
      { id: pending.id, recipientIdentity: pending.recipientIdentity },
    ]);
    db.sessionMeshPresence.findFirst.mockResolvedValue({
      harness: "claude",
      lineage: { sessionId: "parent-b" },
    });
    await enqueueMeshCommunication(db as never, {
      ...input,
      kind: MeshCoordinationEvidenceKind.Acknowledged,
    });
    const write = db.$executeRaw.mock.calls[0]?.[0];
    const snapshot = write.values.find(
      (value: unknown) =>
        typeof value === "string" && value.startsWith('{"version"')
    );
    pending.recipientIdentity = JSON.parse(snapshot);
    expect(pending.recipientIdentity).toMatchObject({
      agentId: "claude:child-b",
      externalSessionId: "parent-b",
    });
    expect(write.strings.join("")).toContain("resolved_at IS NULL");
    expect(await projectMeshCoordinationEvent(db as never, pending, NOW)).toBe(
      MeshCoordinationResolution.Linked
    );
    expect(
      db.sessionMeshCoordinationEvent.createMany.mock.calls.every(
        ([call]) => call.skipDuplicates
      )
    ).toBe(true);
  });

  it.each([event().recipientIdentity, { version: 2 }])(
    "preserves explicit or unknown-version existing evidence on later acknowledgement",
    async (identity) => {
      db.sessionMeshCoordinationEvent.findMany.mockResolvedValue([
        { id: event().id, recipientIdentity: identity },
      ]);
      await enrichPendingMeshRecipient(
        db as never,
        {
          organizationId: ORG,
          userId: USER_B,
          agentId: "claude:child-b",
          deliveryIds: [event().deliveryId],
          observedAt: NOW,
        },
        captureMeshSessionIdentity({
          userId: USER_B,
          agentId: "claude:child-b",
          harness: "claude",
          lineage: { sessionId: "different-explicit-parent" },
        })
      );
      expect(db.$executeRaw).not.toHaveBeenCalled();
    }
  );

  it("reports malformed known-version evidence before repairing from a trusted receipt", async () => {
    db.sessionMeshCoordinationEvent.findMany.mockResolvedValue([
      { id: event().id, recipientIdentity: { version: 1, userId: USER_B } },
    ]);
    await enrichPendingMeshRecipient(
      db as never,
      {
        organizationId: ORG,
        userId: USER_B,
        agentId: "claude:child-b",
        deliveryIds: [event().deliveryId],
        observedAt: NOW,
      },
      captureMeshSessionIdentity({
        userId: USER_B,
        agentId: "claude:child-b",
        harness: "claude",
        lineage: { sessionId: "parent-b" },
      })
    );
    expect(reportSessionMeshImpactEvidenceInvalid).toHaveBeenCalledWith({
      organizationId: ORG,
      coordinationEventId: event().id,
    });
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it("skips known human recipients and authors rather than queueing perpetual Session resolution", async () => {
    const input = {
      organizationId: ORG,
      userId: USER_B,
      agentId: `person:${USER_B}:desktop`,
      deliveryIds: [event().deliveryId],
      kind: MeshCoordinationEvidenceKind.Delivered,
      observedAt: NOW,
    };
    await enqueueMeshCommunication(db as never, input);
    expect(db.sessionMeshDelivery.findMany).not.toHaveBeenCalled();
    db.sessionMeshDelivery.findMany.mockResolvedValue([
      {
        id: event().deliveryId,
        message: {
          id: event().messageId,
          authorUserId: USER_A,
          authorAgentId: `person:${USER_A}:desktop`,
        },
      },
    ]);
    await enqueueMeshCommunication(db as never, {
      ...input,
      agentId: "claude:child-b",
    });
    expect(db.sessionMeshCoordinationEvent.createMany).toHaveBeenCalledWith({
      data: [],
      skipDuplicates: true,
    });
  });

  it("does not run a global delivery query when no actual receipt is named", async () => {
    await enqueueMeshCommunication(db as never, {
      organizationId: ORG,
      userId: USER_B,
      agentId: "claude:child-b",
      kind: MeshCoordinationEvidenceKind.Delivered,
      observedAt: NOW,
    });
    expect(db.sessionMeshDelivery.findMany).not.toHaveBeenCalled();
    expect(db.sessionMeshCoordinationEvent.createMany).not.toHaveBeenCalled();
  });

  it("rotates a missing-upload row for bounded retry and constrains PostgreSQL work", async () => {
    db.sessionMeshCoordinationEvent.findMany.mockResolvedValue([event()]);
    db.sessionMeshCoordinationEvent.findFirst.mockResolvedValue(event());
    db.sessionDetail.findFirst.mockResolvedValue(null);
    const result = await sessionMeshCoordination.drain(
      NOW.getTime() + 5000,
      () => NOW
    );
    expect(result).toMatchObject({ processed: 1, pending: 1 });
    expect(
      db.$executeRaw.mock.calls.some(([sql]) =>
        sql.strings.join("").includes("statement_timeout")
      )
    ).toBe(true);
    expect(db.sessionMeshCoordinationEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          nextAttemptAt: new Date(NOW.getTime() + 5 * 60_000),
        }),
      })
    );
  });

  it("does not let one corrupt event prevent a valid neighbor from resolving", async () => {
    const bad = {
      ...event(),
      id: "0199a1b2-0000-7000-8000-000000000009",
      authorUserId: USER_B,
    };
    db.sessionMeshCoordinationEvent.findMany.mockResolvedValue([bad, event()]);
    db.sessionMeshCoordinationEvent.findFirst.mockImplementation(({ where }) =>
      where.id === bad.id ? bad : event()
    );
    expect(
      await sessionMeshCoordination.drain(NOW.getTime() + 5000, () => NOW)
    ).toMatchObject({ linked: 1, errors: 1 });
    expect(db.sessionMeshCoordinationEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: bad.id }),
        data: expect.objectContaining({ evidenceInvalid: true }),
      })
    );
  });
});

function event(): SessionMeshCoordinationEvent {
  return {
    id: "0199a1b2-0000-7000-8000-000000000008",
    organizationId: ORG,
    deliveryId: "0199a1b2-0000-7000-8000-000000000006",
    messageId: "0199a1b2-0000-7000-8000-000000000007",
    authorUserId: USER_A,
    authorAgentId: "codex:session-a",
    authorIdentity: captureMeshSessionIdentity({
      userId: USER_A,
      agentId: "codex:session-a",
      harness: "codex",
      lineage: { sessionId: "session-a" },
    }),
    recipientUserId: USER_B,
    recipientAgentId: "claude:child-b",
    recipientIdentity: captureMeshSessionIdentity({
      userId: USER_B,
      agentId: "claude:child-b",
      harness: "claude",
      lineage: { sessionId: "parent-b" },
    }),
    observedAt: NOW,
    latestObservedAt: NOW,
    evidenceKind: MeshCoordinationEvidenceKind.Delivered,
    evidenceMessageId: null,
    sourceArtifactId: null,
    targetArtifactId: null,
    artifactLinkId: null,
    resolvedAt: null,
    resolution: null,
    nextAttemptAt: NOW,
    evidenceInvalid: false,
    createdAt: NOW,
  };
}
