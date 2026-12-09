import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import type { JsonObject } from "@repo/api/src/types/common";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import {
  renderCanonicalSessionDetails,
  sessionDetailsValue,
} from "./session-details-test-helpers";

const THREAD_LABEL = "Thread";
const AGENT_ROLE_LABEL = "Agent role";
const SKILL_LABEL = "First attributed skill";
const PROMPT_SOURCE_LABEL = "Prompt source";
const LAUNCHED_BY_RE = /Launched by/i;
const CLIPPED_SKILL_RE = /^s{100,}/;
const ORDINARY_CLAIM_RE = /\bordinary\b/i;

const CODEX_SPAWNED = {
  threadSource: "subagent",
  agentRole: "review-soul",
  agentNickname: "Mencius",
  parentThreadId: "019e6f02-1113-79d2-b26d-9335e524daad",
  depth: 1,
} as const;

const CLAUDE_ATTRIBUTED = {
  threadSource: "unstated",
  firstAttributedSkill: "cl-produce",
  observedSkillCount: 3,
  firstAttributedRecordIndex: 251,
  observedRecordCount: 381,
  promptSource: "sdk",
} as const;

describe("ISS-7259 session-detail launch attribution", () => {
  it("renders Codex's stated spawn facts", () => {
    renderPanel({ facet: CODEX_SPAWNED });

    expect(readRow(THREAD_LABEL)).toBe("Agent-spawned (depth 1)");
    expect(readRow(AGENT_ROLE_LABEL)).toBe("review-soul (Mencius)");
  });

  it("renders a user-started thread", () => {
    renderPanel({ facet: { threadSource: "user" } });

    expect(readRow(THREAD_LABEL)).toBe("User-started");
  });

  it("renders an agent role with no nickname, without an empty parenthetical", () => {
    renderPanel({
      facet: { threadSource: "subagent", agentRole: "explorer" },
    });

    expect(readRow(AGENT_ROLE_LABEL)).toBe("explorer");
  });

  it("qualifies Claude's skill with its record position and never calls it the launcher", () => {
    renderPanel({ facet: CLAUDE_ATTRIBUTED });

    const row = readRow(SKILL_LABEL);
    expect(row).toContain("cl-produce (record 251 of 381)");
    expect(row).toContain("It is 1 of 3 skills attributed in this session.");
    expect(row).toContain("never marks a launch");
    expect(screen.queryByText(LAUNCHED_BY_RE)).toBeNull();
  });

  it("says one skill in the singular", () => {
    renderPanel({
      facet: {
        firstAttributedSkill: "code-review:start",
        observedSkillCount: 1,
      },
    });

    expect(readRow(SKILL_LABEL)).toContain(
      "It is 1 of 1 skill attributed in this session."
    );
  });

  it("renders a bare skill name when the facet carried no position or count", () => {
    renderPanel({
      facet: { firstAttributedSkill: "logical-qa" },
    });

    const row = readRow(SKILL_LABEL);
    expect(row).toContain("logical-qa");
    expect(row).not.toContain("record");
    expect(row).not.toContain("skills attributed");
    expect(row).toContain("never marks a launch");
  });

  it("says a prompt source in words rather than shipping the raw token", () => {
    renderPanel({ facet: CLAUDE_ATTRIBUTED });

    expect(readRow(PROMPT_SOURCE_LABEL)).toBe("Injected by the SDK");
  });

  it("passes an unrecognized prompt source through verbatim", () => {
    renderPanel({
      facet: { promptSource: "resumed" },
    });

    expect(readRow(PROMPT_SOURCE_LABEL)).toBe("resumed");
  });

  it("renders no Thread row for the unstated spawn word Claude always sends", () => {
    renderPanel({ facet: CLAUDE_ATTRIBUTED });

    expect(screen.queryByText(THREAD_LABEL)).toBeNull();
    expect(screen.queryByText(SKILL_LABEL)).not.toBeNull();
  });

  it("keeps an unrecognized spawn word distinct from an unstated one", () => {
    renderPanel({ facet: { threadSource: "unknown" } });

    const row = readRow(THREAD_LABEL);
    expect(row).toContain("Unknown");
    expect(row).toContain("this build is behind");
  });

  it("renders an unheard-of spawn word as Unknown rather than dropping the row", () => {
    renderPanel({ facet: { threadSource: "scheduled" } });

    expect(readRow(THREAD_LABEL)).toContain("Unknown");
  });

  it("discloses the unread spawn word without calling the session ordinary", () => {
    renderPanel({ facet: { threadSource: "scheduled" } });

    const row = readRow(THREAD_LABEL);
    expect(row).toContain("this build is behind");
    expect(row).not.toMatch(ORDINARY_CLAIM_RE);
  });

  it("drops an over-long skill rather than clipping it into a different name", () => {
    renderPanel({
      facet: { ...CLAUDE_ATTRIBUTED, firstAttributedSkill: "s".repeat(129) },
    });

    expect(screen.queryByText(SKILL_LABEL)).toBeNull();
    expect(screen.queryByText(CLIPPED_SKILL_RE)).toBeNull();
    expect(readRow(PROMPT_SOURCE_LABEL)).toBe("Injected by the SDK");
  });

  it("renders no attribution rows when the session carries no facet", () => {
    renderPanel({ facet: null });

    for (const label of [
      THREAD_LABEL,
      AGENT_ROLE_LABEL,
      SKILL_LABEL,
      PROMPT_SOURCE_LABEL,
    ]) {
      expect(screen.queryByText(label)).toBeNull();
    }
    expect(screen.queryByText("Harness")).not.toBeNull();
  });
});

function readRow(label: string): string {
  return (sessionDetailsValue(label).textContent ?? "").trim();
}
function renderPanel({ facet }: { facet: JsonObject | null }) {
  const base = createAgentSessionDetailFixture();
  const session: AgentSessionDetail = {
    ...base,
    metadata: facet === null ? null : { harnessLaunchAttribution: facet },
  };
  renderCanonicalSessionDetails(session);
}
