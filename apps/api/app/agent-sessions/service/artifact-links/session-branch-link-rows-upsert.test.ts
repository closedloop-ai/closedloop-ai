import { describe, expect, it, vi } from "vitest";
import {
  capturedPrLinkWrites,
  prLinkInsertStatements,
} from "@/__tests__/support/agent-sessions/pr-link-writes.test-helpers";
import { POSTGRES_MAX_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";
import type { AgentSessionUpsertTx } from "../records";
import { upsertSessionBranchLinkRows } from "./session-branch-link-rows-upsert";

const ROWS_PAST_BIND_CEILING = POSTGRES_MAX_BIND_PARAMETERS * 2;

describe("upsertSessionBranchLinkRows", () => {
  it("writes every row in one fixed-bind statement however many rows there are", async () => {
    const executeRaw = vi.fn().mockResolvedValue(1);
    const tx = {
      $executeRaw: executeRaw,
    } as unknown as AgentSessionUpsertTx;
    const targetIds = Array.from(
      { length: ROWS_PAST_BIND_CEILING },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`
    );

    await upsertSessionBranchLinkRows(tx, {
      organizationId: "org-1",
      sessionArtifactId: "session-1",
      rows: [...targetIds].reverse().map((targetId) => ({
        targetId,
        data: {
          metadata: { targetId },
          branchParticipation: null,
          branchParticipationMethod: null,
          branchParticipationObservedAt: null,
        },
      })),
    });

    const statements = prLinkInsertStatements(executeRaw);
    expect(statements).toHaveLength(1);
    const [, ...binds] = statements[0] ?? [];
    expect(binds.length).toBeLessThanOrEqual(POSTGRES_MAX_BIND_PARAMETERS);
    expect(capturedPrLinkWrites(executeRaw).map((row) => row.targetId)).toEqual(
      [...targetIds].sort((left, right) => left.localeCompare(right))
    );
  });

  it("issues nothing for no rows", async () => {
    const executeRaw = vi.fn().mockResolvedValue(1);

    await upsertSessionBranchLinkRows(
      { $executeRaw: executeRaw } as unknown as AgentSessionUpsertTx,
      { organizationId: "org-1", sessionArtifactId: "session-1", rows: [] }
    );

    expect(executeRaw).not.toHaveBeenCalled();
  });
});
