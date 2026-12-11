// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
// biome-ignore lint/performance/noNamespaceImport: the module's export set IS the corpus under test — a named-import list would restate the thing being verified, which is exactly how a second story for an already-storied phase slips through.
import * as phaseStories from "../guided-onboarding-phases.stories";
import { WIZARD_PHASES } from "../guided-onboarding-types";

const STORIED_PHASES = Object.entries(phaseStories).flatMap(([name, story]) => {
  if (name === "default") {
    return [];
  }
  const phase = story.args?.phase;
  return phase === undefined ? [] : [phase];
});

describe("guided onboarding phase stories", () => {
  it("gives every wizard phase exactly one story", () => {
    expect([...STORIED_PHASES].sort()).toEqual([...WIZARD_PHASES].sort());
  });
});
