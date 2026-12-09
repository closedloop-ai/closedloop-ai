import { describe, expect, it } from "vitest";
import { LaunchThreadSource } from "../harness/launch-attribution";
import { isUnattendedAgentThread } from "./thread-viewership";

const AGENT_SPAWNED = {
  threadSource: LaunchThreadSource.Subagent,
} as const;

const USER_STARTED = {
  threadSource: LaunchThreadSource.User,
  promptSource: "typed",
} as const;

const VIEWED = true;
const NEVER_VIEWED = false;

describe("ISS-7830: viewership overrides the launch-attribution default", () => {
  it("an agent-spawned thread nobody opened is unattended", () => {
    expect(isUnattendedAgentThread(AGENT_SPAWNED, NEVER_VIEWED)).toBe(true);
  });

  it("the SAME agent-spawned thread, once opened, is attended", () => {
    expect(isUnattendedAgentThread(AGENT_SPAWNED, VIEWED)).toBe(false);
  });

  it("an SDK-injected first prompt behaves the same way in both directions", () => {
    const sdkInjected = {
      threadSource: LaunchThreadSource.Unstated,
      promptSource: "sdk",
    } as const;
    expect(isUnattendedAgentThread(sdkInjected, NEVER_VIEWED)).toBe(true);
    expect(isUnattendedAgentThread(sdkInjected, VIEWED)).toBe(false);
  });

  it("a thread a person started is attended whether or not it was opened", () => {
    expect(isUnattendedAgentThread(USER_STARTED, NEVER_VIEWED)).toBe(false);
    expect(isUnattendedAgentThread(USER_STARTED, VIEWED)).toBe(false);
  });

  it("a session carrying no launch facet is unchanged in both directions", () => {
    expect(isUnattendedAgentThread(undefined, NEVER_VIEWED)).toBe(false);
    expect(isUnattendedAgentThread(undefined, VIEWED)).toBe(false);
  });
});
