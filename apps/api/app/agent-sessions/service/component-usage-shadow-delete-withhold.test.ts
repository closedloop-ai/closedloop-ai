import {
  AgentComponentKind,
  ComponentResolvedState,
} from "@repo/api/src/types/agent-component";
import type {
  SyncedAgentSession,
  SyncedComponentUsage,
} from "@repo/api/src/types/agent-session";
import { PR_INT_MAX } from "@repo/api/src/types/session-artifact-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { persistSessionComponentUsage } from "./component-usage";
import type { AgentSessionUpsertTx } from "./records";

const COMPUTE_TARGET_ID = "019fa000-0000-7000-8000-000000000000";
const AGENT_SESSION_ID = "019fa111-1111-7111-8111-111111111111";
const SKILL_NAME = "deploy";
const SLASH_KEY = `/${SKILL_NAME}`;

function makeTx() {
  const skillRow = {
    componentKey: SKILL_NAME,
    componentKind: AgentComponentKind.Skill,
    content: null,
    externalComponentId: "ext-skill-deploy",
    id: "skill-row-1",
    resolvedState: ComponentResolvedState.Resolved,
  };
  const executeRaw = vi.fn().mockResolvedValue(0);
  const queryRaw = vi.fn().mockResolvedValue([skillRow]);
  const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
  const findMany = vi.fn().mockResolvedValue([skillRow]);
  const tx = {
    $executeRaw: executeRaw,
    $queryRaw: queryRaw,
    agentComponent: { findMany },
    agentComponentSessionUsage: { deleteMany },
  } as unknown as AgentSessionUpsertTx;
  return { deleteMany, executeRaw, tx };
}

function usage(
  overrides: Partial<SyncedComponentUsage> & {
    componentKind: string;
    componentKey: string;
  }
): SyncedComponentUsage {
  return {
    errorCount: 0,
    externalComponentId: null,
    firstInvokedAt: null,
    gitBranch: null,
    harness: null,
    invocations: 0,
    lastInvokedAt: null,
    ...overrides,
  } as SyncedComponentUsage;
}

function sessionWith(components: SyncedComponentUsage[]): SyncedAgentSession {
  return { components } as unknown as SyncedAgentSession;
}

function deletedCommandKeys(deleteMany: ReturnType<typeof vi.fn>): string[] {
  const keys: string[] = [];
  type ShadowDeleteCall = [{ where: { componentKey: { in: string[] } } }];
  for (const [args] of deleteMany.mock.calls as ShadowDeleteCall[]) {
    keys.push(...args.where.componentKey.in);
  }
  return keys;
}

async function persist(components: SyncedComponentUsage[]) {
  const { deleteMany, executeRaw, tx } = makeTx();
  const tally = await persistSessionComponentUsage(
    tx,
    AGENT_SESSION_ID,
    COMPUTE_TARGET_ID,
    sessionWith(components)
  );
  return { deleteMany, executeRaw, tally };
}

describe("the shadowed-command delete waits for its replacement (ISS-8881)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("deletes the stored command row when the skill replacement is written", async () => {
    const { deleteMany } = await persist([
      usage({
        componentKind: AgentComponentKind.Command,
        componentKey: SLASH_KEY,
        invocations: 3,
      }),
    ]);

    expect(deletedCommandKeys(deleteMany)).toEqual([SLASH_KEY]);
  });

  it("withholds the delete when the phantom's own count cannot be stored", async () => {
    const { deleteMany, tally } = await persist([
      usage({
        componentKind: AgentComponentKind.Command,
        componentKey: SLASH_KEY,
        invocations: PR_INT_MAX + 1,
      }),
    ]);

    expect(tally.droppedOverflowUsageBuckets).toEqual([SKILL_NAME]);
    expect(deletedCommandKeys(deleteMany)).toEqual([]);
  });

  it("withholds the delete for EVERY branch when one branch overflows", async () => {
    const { deleteMany, tally } = await persist([
      usage({
        componentKind: AgentComponentKind.Command,
        componentKey: SLASH_KEY,
        gitBranch: "feat/sound",
        invocations: 7,
      }),
      usage({
        componentKind: AgentComponentKind.Command,
        componentKey: SLASH_KEY,
        gitBranch: "feat/corrupt",
        invocations: PR_INT_MAX + 1,
      }),
    ]);

    expect(tally.droppedOverflowUsageBuckets).toEqual([SKILL_NAME]);
    expect(deletedCommandKeys(deleteMany)).toEqual([]);
  });

  it("still deletes when a DIFFERENT component's bucket is the one dropped", async () => {
    const { deleteMany, tally } = await persist([
      usage({
        componentKind: AgentComponentKind.Command,
        componentKey: SLASH_KEY,
        invocations: 3,
      }),
      usage({
        componentKind: AgentComponentKind.Skill,
        componentKey: "unrelated",
        invocations: PR_INT_MAX + 1,
      }),
    ]);

    expect(tally.droppedOverflowUsageBuckets).toEqual(["unrelated"]);
    expect(deletedCommandKeys(deleteMany)).toEqual([SLASH_KEY]);
  });
});
