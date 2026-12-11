import { describe, expect, it } from "vitest";
import type { NormalizedToolUse } from "../types";
import {
  isAutomatedPromptInjection,
  recordScheduledPrompt,
  type ScheduledPromptRegistry,
} from "./prompt-injection";

function makeRegistry(): ScheduledPromptRegistry {
  return { scheduledPrompts: [] };
}

function makeTu(): NormalizedToolUse {
  return { name: "ScheduleWakeup", timestamp: null };
}

describe("isAutomatedPromptInjection — exact text match (Branch 7[0])", () => {
  it("consumes a registered prompt when the raw text matches exactly", () => {
    const registry = makeRegistry();
    const tu = makeTu();
    recordScheduledPrompt(registry, "run the build", tu);

    expect(isAutomatedPromptInjection(registry, "run the build")).toBe(true);
  });

  it("only consumes once — a second identical injection is NOT suppressed", () => {
    const registry = makeRegistry();
    const tu = makeTu();
    recordScheduledPrompt(registry, "run the build", tu);

    isAutomatedPromptInjection(registry, "run the build");
    expect(isAutomatedPromptInjection(registry, "run the build")).toBe(false);
  });

  it("does not suppress a failed ScheduleWakeup (isError=true skips the registration)", () => {
    const registry = makeRegistry();
    const tu = makeTu();
    tu.isError = true;
    recordScheduledPrompt(registry, "wakeup prompt", tu);

    expect(isAutomatedPromptInjection(registry, "wakeup prompt")).toBe(false);
  });
});

describe("isAutomatedPromptInjection — slash-command form without args (Branches 10[1], 11[1], 12[1], 12[2])", () => {
  it("strips leading slash and matches when args tag is absent", () => {
    const registry = makeRegistry();
    const tu = makeTu();
    recordScheduledPrompt(registry, "buildfix", tu);

    const text = "<command-name>/buildfix</command-name>";
    expect(isAutomatedPromptInjection(registry, text)).toBe(true);
  });

  it("does NOT match a second injection after the registration is consumed", () => {
    const registry = makeRegistry();
    const tu = makeTu();
    recordScheduledPrompt(registry, "buildfix", tu);

    const text = "<command-name>/buildfix</command-name>";
    isAutomatedPromptInjection(registry, text);
    expect(isAutomatedPromptInjection(registry, text)).toBe(false);
  });
});
