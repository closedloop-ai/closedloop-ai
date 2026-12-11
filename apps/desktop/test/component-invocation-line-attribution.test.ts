import assert from "node:assert/strict";
import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import { describe, test } from "vitest";
import { invocationLineColumns } from "../src/main/database/component-invocation-row-writer.js";
import { deriveAgentComponentInvocationCandidates } from "../src/main/database/component-invocations.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-09-21T17:00:00.000Z";
const MAIN_AGENT = "main-agent";

function session() {
  return makeSession({
    sessionId: "line-attribution-session",
    startedAt: NOW,
    toolUses: [
      {
        id: "toolu_main_edit",
        providerToolUseId: "toolu_main_edit",
        name: "Edit",
        timestamp: "2026-09-21T17:00:01.000Z",
        diffDelta: { add: 12, del: 4 },
      },
      {
        id: "toolu_child_edit",
        providerToolUseId: "toolu_child_edit",
        name: "Edit",
        timestamp: "2026-09-21T17:00:02.000Z",
        subagentId: "agent-child",
        diffDelta: { add: 0, del: 37 },
      },
      {
        id: "toolu_read",
        providerToolUseId: "toolu_read",
        name: "Read",
        timestamp: "2026-09-21T17:00:03.000Z",
      },
      {
        id: "toolu_skill",
        providerToolUseId: "toolu_skill",
        name: "Skill",
        skillName: "frankenstein",
        timestamp: "2026-09-21T17:00:04.000Z",
        diffDelta: { add: 99, del: 99 },
      },
      {
        id: "toolu_corrupt",
        providerToolUseId: "toolu_corrupt",
        name: "Write",
        timestamp: "2026-09-21T17:00:05.000Z",
        diffDelta: { add: 1.5, del: 0 },
      },
    ],
    subagents: [
      {
        id: "agent-child",
        name: "Claude subagent child",
        nativeSubagentId: "agent-child",
        type: "code-reviewer",
        startedAt: NOW,
      },
    ],
  });
}

function linesById(): Map<
  string,
  { linesAdded: number | null; linesRemoved: number | null; kind: string }
> {
  return new Map(
    deriveAgentComponentInvocationCandidates(session(), MAIN_AGENT, NOW).map(
      (candidate) => [
        candidate.externalInvocationId,
        {
          linesAdded: candidate.linesAdded,
          linesRemoved: candidate.linesRemoved,
          kind: candidate.componentKind,
        },
      ]
    )
  );
}

describe("per-invocation line attribution", () => {
  test("gives each mutating call its own delta, not a shared total", () => {
    const rows = linesById();
    assert.deepEqual(rows.get("toolu_main_edit"), {
      linesAdded: 12,
      linesRemoved: 4,
      kind: AgentComponentInvocationKind.Tool,
    });
    assert.deepEqual(rows.get("toolu_child_edit"), {
      linesAdded: 0,
      linesRemoved: 37,
      kind: AgentComponentInvocationKind.Tool,
    });
  });

  test("leaves a call with no recorded delta NULL, never a measured zero", () => {
    const read = rows(linesById(), "toolu_read");
    assert.equal(read.linesAdded, null);
    assert.equal(read.linesRemoved, null);
  });

  test("does not forward a delta through the legacy skill tool lane", () => {
    const skill = rows(linesById(), "toolu_skill");
    assert.equal(skill.kind, AgentComponentInvocationKind.Skill);
    assert.equal(skill.linesAdded, null);
    assert.equal(skill.linesRemoved, null);
  });

  test("refuses a delta paired with a kind nothing measures lines for", () => {
    assert.deepEqual(
      invocationLineColumns({
        componentKind: AgentComponentInvocationKind.Skill,
        diffDelta: { add: 99, del: 99 },
      }),
      { linesAdded: null, linesRemoved: null }
    );
    assert.deepEqual(
      invocationLineColumns({
        componentKind: AgentComponentInvocationKind.Tool,
        diffDelta: { add: 99, del: 99 },
      }),
      { linesAdded: 99, linesRemoved: 99 }
    );
  });

  test("refuses a corrupt delta whole rather than persisting its good half", () => {
    const corrupt = rows(linesById(), "toolu_corrupt");
    assert.equal(corrupt.linesAdded, null);
    assert.equal(corrupt.linesRemoved, null);
  });
});

function rows(
  map: ReturnType<typeof linesById>,
  id: string
): { linesAdded: number | null; linesRemoved: number | null; kind: string } {
  const row = map.get(id);
  if (!row) {
    throw new Error(`no candidate for ${id}`);
  }
  return row;
}
