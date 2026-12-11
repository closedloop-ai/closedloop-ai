import type { JsonObject, JsonValue } from "@repo/api/src/types/common";
import { describe, expect, it } from "vitest";
import {
  extractSessionLaunchAttribution,
  formatAttributedSkill,
} from "../session-launch-attribution-view";

const EMPTY_VIEW = {
  threadSource: null,
  agentRole: null,
  agentNickname: null,
  depth: null,
  firstAttributedSkill: null,
  observedSkillCount: null,
  firstAttributedRecordIndex: null,
  observedRecordCount: null,
  promptSource: null,
};

describe("extractSessionLaunchAttribution (ISS-7259)", () => {
  it("drops every skill-dependent number when the skill name is unusable", () => {
    const view = extractSessionLaunchAttribution({
      harnessLaunchAttribution: {
        firstAttributedSkill: "s".repeat(129),
        observedSkillCount: 3,
        firstAttributedRecordIndex: 251,
        observedRecordCount: 381,
        promptSource: "sdk",
      },
    });

    expect(view).toEqual({ ...EMPTY_VIEW, promptSource: "sdk" });
  });

  it("keeps the skill-dependent numbers when the skill name is usable", () => {
    const view = extractSessionLaunchAttribution({
      harnessLaunchAttribution: {
        firstAttributedSkill: "cl-produce",
        observedSkillCount: 3,
        firstAttributedRecordIndex: 251,
        observedRecordCount: 381,
        promptSource: "sdk",
      },
    });

    expect(view).toEqual({
      ...EMPTY_VIEW,
      firstAttributedSkill: "cl-produce",
      observedSkillCount: 3,
      firstAttributedRecordIndex: 251,
      observedRecordCount: 381,
      promptSource: "sdk",
    });
  });

  it("drops both position members when the index is past the scan count", () => {
    const view = extractSessionLaunchAttribution({
      harnessLaunchAttribution: {
        firstAttributedSkill: "cl-produce",
        observedSkillCount: 3,
        firstAttributedRecordIndex: 251,
        observedRecordCount: 3,
      },
    });

    expect(view).toEqual({
      ...EMPTY_VIEW,
      firstAttributedSkill: "cl-produce",
      observedSkillCount: 3,
    });
  });

  it("renders no record position for an index past the scan count", () => {
    const view = extractSessionLaunchAttribution({
      harnessLaunchAttribution: {
        firstAttributedSkill: "cl-produce",
        observedSkillCount: 3,
        firstAttributedRecordIndex: 251,
        observedRecordCount: 3,
      },
    });
    if (view === null) {
      throw new Error("the skill name alone must yield a view");
    }

    const formatted = formatAttributedSkill(view);

    expect(formatted?.value).toBe("cl-produce");
    expect(formatted?.explanation).toContain("1 of 3 skills");
  });

  it("drops a record index that arrives without its scan count", () => {
    const view = extractSessionLaunchAttribution({
      harnessLaunchAttribution: {
        firstAttributedSkill: "cl-produce",
        firstAttributedRecordIndex: 251,
      },
    });

    expect(view).toEqual({
      ...EMPTY_VIEW,
      firstAttributedSkill: "cl-produce",
    });
  });

  it("returns null for a facet stating only the unstated spawn word", () => {
    expect(
      extractSessionLaunchAttribution({
        harnessLaunchAttribution: { threadSource: "unstated" },
      })
    ).toBeNull();
  });

  it("keeps an unrecognized spawn word", () => {
    expect(
      extractSessionLaunchAttribution({
        harnessLaunchAttribution: { threadSource: "unknown" },
      })
    ).toEqual({ ...EMPTY_VIEW, threadSource: "unknown" });
  });

  it("normalizes a spawn word outside the union to unknown, not to absent", () => {
    expect(
      extractSessionLaunchAttribution({
        harnessLaunchAttribution: { threadSource: "scheduled" },
      })
    ).toEqual({ ...EMPTY_VIEW, threadSource: "unknown" });
  });

  it("keeps a user-started spawn word", () => {
    expect(
      extractSessionLaunchAttribution({
        harnessLaunchAttribution: { threadSource: "user" },
      })
    ).toEqual({ ...EMPTY_VIEW, threadSource: "user" });
  });

  it("returns a view when the prompt source is the only stated member", () => {
    expect(
      extractSessionLaunchAttribution({
        harnessLaunchAttribution: { promptSource: "typed" },
      })
    ).toEqual({ ...EMPTY_VIEW, promptSource: "typed" });
  });

  it("keeps a zero depth and rejects a negative or fractional one", () => {
    const readDepth = (depth: JsonValue) =>
      extractSessionLaunchAttribution({
        harnessLaunchAttribution: { threadSource: "subagent", depth },
      })?.depth;

    expect(readDepth(0)).toBe(0);
    expect(readDepth(-1)).toBeNull();
    expect(readDepth(1.5)).toBeNull();
  });

  it.each<JsonObject | null>([
    null,
    {},
    { harnessLaunchAttribution: "nonsense" },
  ])(
    "returns null when the blob carries no readable facet (%j)",
    (metadata) => {
      expect(extractSessionLaunchAttribution(metadata)).toBeNull();
    }
  );
});
