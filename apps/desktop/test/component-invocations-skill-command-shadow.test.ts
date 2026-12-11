import assert from "node:assert/strict";
import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import {
  NormalizedDefinitionKind,
  type NormalizedSession,
} from "@repo/lib/harness/types";
import { describe, test } from "vitest";
import { deriveAgentComponentInvocationCandidates } from "../src/main/database/component-invocations.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-07-22T17:00:00.000Z";
const TS = "2026-07-22T17:00:01.000Z";

function commandKeys(
  sessionId: string,
  overrides: Partial<NormalizedSession>
): string[] {
  const candidates = deriveAgentComponentInvocationCandidates(
    makeSession({ sessionId, ...overrides }),
    "main-agent",
    NOW
  );
  return candidates
    .filter(
      (candidate) =>
        candidate.componentKind === AgentComponentInvocationKind.Command
    )
    .map((candidate) => candidate.componentKey);
}

describe("ISS-4775 skill/command shadow suppression", () => {
  test("a slash-invoked skill yields only the Skill candidate, no phantom command", () => {
    const candidates = deriveAgentComponentInvocationCandidates(
      makeSession({
        sessionId: "slash-invoked-skill",
        messages: [{ role: "human", timestamp: TS, text: "/cl-ci-babysit" }],
        slashCommands: [{ name: "/cl-ci-babysit", timestamp: TS }],
        skills: [{ name: "cl-ci-babysit", timestamp: TS }],
        toolUses: [
          {
            name: "Skill",
            kind: "harness" as const,
            skillName: "cl-ci-babysit",
            timestamp: TS,
          },
        ],
      }),
      "main-agent",
      NOW
    );
    const commandCandidates = candidates.filter(
      (candidate) =>
        candidate.componentKind === AgentComponentInvocationKind.Command
    );
    assert.equal(commandCandidates.length, 0);
    const skillCandidates = candidates.filter(
      (candidate) =>
        candidate.componentKind === AgentComponentInvocationKind.Skill
    );
    assert.equal(skillCandidates.length, 1);
    assert.equal(skillCandidates[0]?.componentKey, "cl-ci-babysit");
  });

  test("a genuine non-skill command still emits", () => {
    assert.deepEqual(
      commandKeys("genuine-command", {
        messages: [{ role: "human", timestamp: TS, text: "/deploy" }],
        slashCommands: [{ name: "/deploy", timestamp: TS }],
      }),
      ["/deploy"]
    );
  });

  test("tool-use-only legacy Skill (normalizedName 'Skill') still suppresses its phantom command", () => {
    assert.deepEqual(
      commandKeys("legacy-skill-tool-use-only", {
        messages: [{ role: "human", timestamp: TS, text: "/review" }],
        slashCommands: [{ name: "/review", timestamp: TS }],
        toolUses: [
          {
            name: "Skill",
            rawName: "Skill",
            normalizedName: "Skill",
            kind: "harness" as const,
            skillName: "review",
            timestamp: TS,
          },
        ],
      }),
      []
    );
  });

  test("a resolved command sharing a skill's bare name still emits", () => {
    assert.deepEqual(
      commandKeys("resolved-command-name-collision", {
        messages: [{ role: "human", timestamp: TS, text: "/review" }],
        slashCommands: [
          {
            name: "/review",
            timestamp: TS,
            definitionSnapshot: {
              kind: NormalizedDefinitionKind.Command,
              rawName: "/review",
              normalizedName: "/review",
              content: "---\nname: review\n---\nReview the diff.\n",
              capturedAt: TS,
            },
          },
        ],
        skills: [{ name: "review", timestamp: TS }],
        toolUses: [
          {
            name: "Skill",
            kind: "harness" as const,
            skillName: "review",
            timestamp: TS,
          },
        ],
      }),
      ["/review"]
    );
  });
});

describe("ISS-4810 per-occurrence skill/command shadow correlation", () => {
  const FIRST = "2026-07-22T17:00:01.000Z";
  const ESCAPED = "2026-07-22T17:00:02.000Z";
  const SECOND = "2026-07-22T17:00:03.000Z";

  test("three slash invocations against two Skill invocations keep the unpaired command", () => {
    assert.deepEqual(
      commandKeys("escaped-slash-skill", {
        messages: [
          { role: "human", timestamp: FIRST, text: "/foo" },
          { role: "human", timestamp: ESCAPED, text: "/foo" },
          { role: "human", timestamp: SECOND, text: "/foo" },
        ],
        slashCommands: [
          { name: "/foo", timestamp: FIRST },
          { name: "/foo", timestamp: ESCAPED },
          { name: "/foo", timestamp: SECOND },
        ],
        skills: [
          { name: "foo", timestamp: FIRST, providerToolUseId: "toolu_foo_1" },
          { name: "foo", timestamp: SECOND, providerToolUseId: "toolu_foo_2" },
        ],
      }),
      ["/foo"]
    );
  });

  test("the surviving command is the slash turn no Skill invocation followed", () => {
    const candidates = deriveAgentComponentInvocationCandidates(
      makeSession({
        sessionId: "escaped-slash-skill-identity",
        messages: [
          { role: "human", timestamp: FIRST, text: "/foo" },
          { role: "human", timestamp: ESCAPED, text: "/foo" },
          { role: "human", timestamp: SECOND, text: "/foo" },
        ],
        slashCommands: [
          { name: "/foo", timestamp: FIRST },
          { name: "/foo", timestamp: ESCAPED },
          { name: "/foo", timestamp: SECOND },
        ],
        skills: [
          { name: "foo", timestamp: FIRST, providerToolUseId: "toolu_foo_1" },
          { name: "foo", timestamp: SECOND, providerToolUseId: "toolu_foo_2" },
        ],
      }),
      "main-agent",
      NOW
    );
    const survivors = candidates.filter(
      (candidate) =>
        candidate.componentKind === AgentComponentInvocationKind.Command
    );
    assert.equal(survivors.length, 1);
    assert.equal(survivors[0]?.invokedAt, ESCAPED);
    assert.equal(
      candidates.filter(
        (candidate) =>
          candidate.componentKind === AgentComponentInvocationKind.Skill
      ).length,
      2
    );
  });

  test("a skills entry and its legacy Skill tool_use count as ONE occurrence", () => {
    assert.deepEqual(
      commandKeys("skill-and-tool-use-same-invocation", {
        messages: [
          { role: "human", timestamp: FIRST, text: "/foo" },
          { role: "human", timestamp: SECOND, text: "/foo" },
        ],
        slashCommands: [
          { name: "/foo", timestamp: FIRST },
          { name: "/foo", timestamp: SECOND },
        ],
        skills: [{ name: "foo", timestamp: FIRST }],
        toolUses: [
          {
            name: "Skill",
            kind: "harness" as const,
            skillName: "foo",
            timestamp: FIRST,
          },
        ],
      }),
      ["/foo"]
    );
  });

  test("a Skill invocation that precedes the slash turn does NOT claim it", () => {
    assert.deepEqual(
      commandKeys("skill-before-escaped-slash", {
        messages: [{ role: "human", timestamp: SECOND, text: "/foo" }],
        slashCommands: [{ name: "/foo", timestamp: SECOND }],
        skills: [
          { name: "foo", timestamp: FIRST, providerToolUseId: "toolu_foo_pre" },
        ],
      }),
      ["/foo"]
    );
  });

  test("a Skill invocation still claims the slash turn that precedes it", () => {
    assert.deepEqual(
      commandKeys("skill-after-slash", {
        messages: [{ role: "human", timestamp: FIRST, text: "/foo" }],
        slashCommands: [{ name: "/foo", timestamp: FIRST }],
        skills: [
          {
            name: "foo",
            timestamp: SECOND,
            providerToolUseId: "toolu_foo_post",
          },
        ],
      }),
      []
    );
  });

  test("a SUBAGENT's skill invocation does not claim the main agent's slash turn", () => {
    assert.deepEqual(
      commandKeys("subagent-skill-vs-main-slash", {
        messages: [{ role: "human", timestamp: SECOND, text: "/foo" }],
        slashCommands: [{ name: "/foo", timestamp: SECOND }],
        subagents: [{ id: "sub-1", name: "worker", startedAt: FIRST }],
        skills: [
          {
            name: "foo",
            timestamp: SECOND,
            providerToolUseId: "toolu_foo_sub",
            subagentId: "sub-1",
          },
        ],
      }),
      ["/foo"]
    );
  });

  test("more Skill invocations than slash turns suppresses only the slash turns", () => {
    assert.deepEqual(
      commandKeys("skill-invoked-without-slash", {
        messages: [{ role: "human", timestamp: FIRST, text: "/foo" }],
        slashCommands: [{ name: "/foo", timestamp: FIRST }],
        skills: [
          { name: "foo", timestamp: FIRST, providerToolUseId: "toolu_foo_1" },
          { name: "foo", timestamp: SECOND, providerToolUseId: "toolu_foo_2" },
        ],
      }),
      []
    );
  });
});
