import { describe, expect, it } from "vitest";
import {
  buildHarnessLaunchAttribution,
  LaunchThreadSource,
  MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS,
  normalizeLaunchThreadSource,
} from "./launch-attribution";

const EXPECTED_THREAD_SOURCES = ["user", "subagent", "unstated", "unknown"];

describe("LaunchThreadSource", () => {
  it("exposes exactly the four members the persistence boundary accepts", () => {
    expect(Object.values(LaunchThreadSource)).toEqual(EXPECTED_THREAD_SOURCES);
  });
});

describe("normalizeLaunchThreadSource", () => {
  it("maps each harness spelling onto its member", () => {
    expect(normalizeLaunchThreadSource("user")).toBe(LaunchThreadSource.User);
    expect(normalizeLaunchThreadSource("subagent")).toBe(
      LaunchThreadSource.Subagent
    );
  });

  it("reports an unrecognised value as Unknown, not as Unstated", () => {
    expect(normalizeLaunchThreadSource("orchestrator")).toBe(
      LaunchThreadSource.Unknown
    );
    expect(normalizeLaunchThreadSource("")).toBe(LaunchThreadSource.Unstated);
    expect(normalizeLaunchThreadSource(undefined)).toBe(
      LaunchThreadSource.Unstated
    );
  });

  it("degrades a malformed non-string to Unstated instead of throwing", () => {
    expect(normalizeLaunchThreadSource(7)).toBe(LaunchThreadSource.Unstated);
    expect(normalizeLaunchThreadSource(null)).toBe(LaunchThreadSource.Unstated);
    expect(normalizeLaunchThreadSource({ thread_source: "user" })).toBe(
      LaunchThreadSource.Unstated
    );
  });
});

describe("buildHarnessLaunchAttribution", () => {
  it("returns undefined when nothing was captured", () => {
    expect(buildHarnessLaunchAttribution({})).toBeUndefined();
  });

  it("does not manufacture a facet from a bare Unstated spawn word", () => {
    expect(
      buildHarnessLaunchAttribution({
        threadSource: LaunchThreadSource.Unstated,
      })
    ).toBeUndefined();
  });

  it("emits the whole facet, with Unstated filled in, for a Claude capture", () => {
    expect(
      buildHarnessLaunchAttribution({
        firstAttributedSkill: "cl-produce",
        observedSkillCount: 2,
        promptSource: "typed",
      })
    ).toEqual({
      threadSource: LaunchThreadSource.Unstated,
      firstAttributedSkill: "cl-produce",
      observedSkillCount: 2,
      promptSource: "typed",
    });
  });

  it("never emits an orphan observedSkillCount when the skill name is dropped", () => {
    expect(
      buildHarnessLaunchAttribution({
        firstAttributedSkill: "x".repeat(
          MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS + 1
        ),
        observedSkillCount: 1,
      })
    ).toBeUndefined();
  });

  it("drops an orphan count but keeps the rest of the facet", () => {
    expect(
      buildHarnessLaunchAttribution({
        threadSource: LaunchThreadSource.Subagent,
        firstAttributedSkill: "x".repeat(
          MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS + 1
        ),
        observedSkillCount: 3,
        promptSource: "typed",
      })
    ).toEqual({
      threadSource: LaunchThreadSource.Subagent,
      promptSource: "typed",
    });
  });

  it("omits absent members rather than serializing them as null", () => {
    const facet = buildHarnessLaunchAttribution({
      threadSource: LaunchThreadSource.Subagent,
      agentRole: "review-soul",
      agentNickname: undefined,
      parentThreadId: "",
    });

    expect(facet).toEqual({
      threadSource: LaunchThreadSource.Subagent,
      agentRole: "review-soul",
    });
    expect(facet && "agentNickname" in facet).toBe(false);
    expect(facet && "parentThreadId" in facet).toBe(false);
  });

  it("drops a string longer than the identifier cap, keeping its siblings", () => {
    const facet = buildHarnessLaunchAttribution({
      threadSource: LaunchThreadSource.Subagent,
      firstAttributedSkill: "x".repeat(MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS + 1),
      agentRole: "review-soul",
    });

    expect(facet).toEqual({
      threadSource: LaunchThreadSource.Subagent,
      agentRole: "review-soul",
    });
  });

  it("keeps a string exactly at the cap, so the bound is inclusive", () => {
    const atCap = "x".repeat(MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS);
    expect(
      buildHarnessLaunchAttribution({
        threadSource: LaunchThreadSource.Subagent,
        firstAttributedSkill: atCap,
      })
    ).toEqual({
      threadSource: LaunchThreadSource.Subagent,
      firstAttributedSkill: atCap,
    });
  });

  it("never emits the position pair without the skill it positions", () => {
    expect(
      buildHarnessLaunchAttribution({
        firstAttributedSkill: "x".repeat(
          MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS + 1
        ),
        firstAttributedRecordIndex: 5,
        observedRecordCount: 9,
      })
    ).toBeUndefined();
  });

  it("keeps the position pair alongside a skill it can name", () => {
    expect(
      buildHarnessLaunchAttribution({
        firstAttributedSkill: "cl-produce",
        observedSkillCount: 1,
        firstAttributedRecordIndex: 5,
        observedRecordCount: 9,
      })
    ).toEqual({
      threadSource: LaunchThreadSource.Unstated,
      firstAttributedSkill: "cl-produce",
      observedSkillCount: 1,
      firstAttributedRecordIndex: 5,
      observedRecordCount: 9,
    });
  });

  it("drops an orphan position pair without taking the rest of the facet with it", () => {
    const facet = buildHarnessLaunchAttribution({
      threadSource: LaunchThreadSource.Subagent,
      firstAttributedRecordIndex: 5,
      observedRecordCount: 9,
      agentRole: "review-soul",
    });

    expect(facet).toEqual({
      threadSource: LaunchThreadSource.Subagent,
      agentRole: "review-soul",
    });
    expect(facet && "firstAttributedRecordIndex" in facet).toBe(false);
    expect(facet && "observedRecordCount" in facet).toBe(false);
  });

  it("keeps a zero depth, which is a value and not an absence", () => {
    expect(
      buildHarnessLaunchAttribution({
        threadSource: LaunchThreadSource.Subagent,
        depth: 0,
      })
    ).toEqual({ threadSource: LaunchThreadSource.Subagent, depth: 0 });
  });
});
