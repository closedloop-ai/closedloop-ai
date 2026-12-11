import type { AgentComponentInvocationSyncPart } from "@repo/api/src/types/agent-component-invocation";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tx: vi.fn(),
  ensureDefinitionVersion: vi.fn(),
  recordDefinitionSourceOccurrence: vi.fn(),
  logError: vi.fn(),
  logInfo: vi.fn(),
}));

vi.mock("@repo/database", () => {
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => ({
    strings: [...strings],
    values,
  });
  const withDb = Object.assign(vi.fn(), { tx: mocks.tx });
  return {
    Prisma: { sql },
    SourceAccessState: { accessible: "accessible" },
    SourceOccurrenceType: {
      local: "local",
      repository: "repository",
      pack: "pack",
    },
    withDb,
  };
});

vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError, info: mocks.logInfo },
}));

vi.mock("@/app/definition-registry/service", () => ({
  ensureDefinitionVersion: mocks.ensureDefinitionVersion,
  recordDefinitionSourceOccurrence: mocks.recordDefinitionSourceOccurrence,
}));

import {
  buildItem,
  buildPart,
  COMPUTE_TARGET_ID,
  installStatefulDb,
  ORGANIZATION_ID,
} from "@/__tests__/support/agent-sessions/service/component-invocations.test-db";
import { agentComponentInvocationsService } from "./component-invocations";

function ingest(part: AgentComponentInvocationSyncPart) {
  return agentComponentInvocationsService.ingestPart({
    organizationId: ORGANIZATION_ID,
    computeTargetId: COMPUTE_TARGET_ID,
    part,
  });
}

describe("ISS-13679 activation of a renumbered generation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("moves the rows an early invocation pushed down instead of re-inserting them", async () => {
    const { db, invocations } = installStatefulDb(mocks.tx);
    const [first, second] = ["a", "b"].map((id, sequence) =>
      buildItem({ externalInvocationId: `invocation-${id}`, sequence })
    );
    if (!(first && second)) {
      throw new Error("Two invocations were not built");
    }
    const landed = buildItem({
      externalInvocationId: "invocation-landed",
      sequence: 0,
    });
    await ingest(
      buildPart({
        allItems: [first, second],
        sourceUpdatedAt: "2026-07-22T12:00:00.000Z",
      })
    );
    const idsBefore = invocations.map((row) => row.id);

    await ingest(
      buildPart({
        allItems: [
          landed,
          { ...first, sequence: 1 },
          { ...second, sequence: 2 },
        ],
        sourceUpdatedAt: "2026-07-22T12:01:00.000Z",
      })
    );

    expect(
      invocations.map(({ id, externalInvocationId, sequence }) => ({
        id,
        externalInvocationId,
        sequence,
      }))
    ).toEqual([
      { id: idsBefore[0], externalInvocationId: "invocation-a", sequence: 1 },
      { id: idsBefore[1], externalInvocationId: "invocation-b", sequence: 2 },
      {
        id: expect.any(String),
        externalInvocationId: "invocation-landed",
        sequence: 0,
      },
    ]);
    expect(db.agentComponentInvocation.deleteMany).not.toHaveBeenCalled();
    expect(mocks.logInfo).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({
        activeRows: 2,
        unchanged: 0,
        resequenced: 2,
        rewritten: 0,
        inserted: 1,
        deleted: 0,
      })
    );
  });
});
