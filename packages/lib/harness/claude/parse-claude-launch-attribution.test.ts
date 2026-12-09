import { describe, expect, it } from "vitest";
import {
  LaunchThreadSource,
  MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS,
} from "../launch-attribution";
import { parseClaudeTranscript } from "./parse-claude";
import { assistantLine, userLine } from "./parse-claude.test-fixtures";

describe("parseClaudeTranscript — harnessLaunchAttribution", () => {
  it("captures the first attributionSkill and the turn's promptSource", async () => {
    const session = await parseClaudeTranscript(
      [
        userLine({ promptSource: "typed" }),
        assistantLine({ attributionSkill: "cl-produce" }),
      ],
      { sessionId: "attribution-basic" }
    );

    expect(session?.harnessLaunchAttribution).toEqual({
      threadSource: LaunchThreadSource.Unstated,
      firstAttributedSkill: "cl-produce",
      observedSkillCount: 1,
      firstAttributedRecordIndex: 2,
      observedRecordCount: 2,
      promptSource: "typed",
    });
  });

  it("keeps the FIRST skill and counts the rest, so one value is not read as the only value", async () => {
    const session = await parseClaudeTranscript(
      [
        assistantLine({ attributionSkill: "cl-produce" }),
        assistantLine({ attributionSkill: "cl-produce" }),
        assistantLine({ attributionSkill: "code-review:start" }),
      ],
      { sessionId: "attribution-multi" }
    );

    expect(session?.harnessLaunchAttribution).toEqual({
      threadSource: LaunchThreadSource.Unstated,
      firstAttributedSkill: "cl-produce",
      observedSkillCount: 2,
      firstAttributedRecordIndex: 1,
      observedRecordCount: 3,
    });
  });

  it("omits the facet entirely when the transcript attributes nothing", async () => {
    const session = await parseClaudeTranscript([userLine(), assistantLine()], {
      sessionId: "attribution-absent",
    });

    expect(session?.harnessLaunchAttribution).toBeUndefined();
    expect(session && "harnessLaunchAttribution" in session).toBe(false);
  });

  it("records promptSource alone when no skill was attributed", async () => {
    const session = await parseClaudeTranscript(
      [userLine({ promptSource: "sdk" }), assistantLine()],
      { sessionId: "attribution-prompt-only" }
    );

    expect(session?.harnessLaunchAttribution).toEqual({
      threadSource: LaunchThreadSource.Unstated,
      promptSource: "sdk",
    });
  });

  it("ignores a non-string attributionSkill instead of persisting it", async () => {
    const session = await parseClaudeTranscript(
      [assistantLine({ attributionSkill: { name: "cl-produce" } })],
      { sessionId: "attribution-malformed" }
    );

    expect(session?.harnessLaunchAttribution).toBeUndefined();
  });

  it("omits the facet when the ONLY attributed skill is too long to name", async () => {
    const session = await parseClaudeTranscript(
      [
        assistantLine({
          attributionSkill: "x".repeat(MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS + 1),
        }),
      ],
      { sessionId: "attribution-overlong-only" }
    );

    expect(session?.harnessLaunchAttribution).toBeUndefined();
    expect(session && "harnessLaunchAttribution" in session).toBe(false);
  });

  it("keeps a skill named at exactly the cap", async () => {
    const atCap = "x".repeat(MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS);
    const session = await parseClaudeTranscript(
      [assistantLine({ attributionSkill: atCap })],
      { sessionId: "attribution-at-cap" }
    );

    expect(session?.harnessLaunchAttribution).toEqual({
      threadSource: LaunchThreadSource.Unstated,
      firstAttributedSkill: atCap,
      observedSkillCount: 1,
      firstAttributedRecordIndex: 1,
      observedRecordCount: 1,
    });
  });

  it("names the first RECORDABLE skill when an earlier one is too long, and positions it there", async () => {
    const session = await parseClaudeTranscript(
      [
        assistantLine({
          attributionSkill: "x".repeat(MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS + 1),
        }),
        assistantLine({ attributionSkill: "cl-produce" }),
      ],
      { sessionId: "attribution-overlong-then-valid" }
    );

    expect(session?.harnessLaunchAttribution).toEqual({
      threadSource: LaunchThreadSource.Unstated,
      firstAttributedSkill: "cl-produce",
      observedSkillCount: 1,
      firstAttributedRecordIndex: 2,
      observedRecordCount: 2,
    });
  });

  it("positions a skill attributed deep inside the session, with the transcript length as its denominator", async () => {
    const session = await parseClaudeTranscript(
      [
        userLine(),
        assistantLine(),
        userLine(),
        assistantLine(),
        assistantLine({ attributionSkill: "cl-produce" }),
        userLine(),
        assistantLine(),
        userLine(),
        assistantLine(),
      ],
      { sessionId: "attribution-deep" }
    );

    expect(session?.harnessLaunchAttribution).toEqual({
      threadSource: LaunchThreadSource.Unstated,
      firstAttributedSkill: "cl-produce",
      observedSkillCount: 1,
      firstAttributedRecordIndex: 5,
      observedRecordCount: 9,
    });
  });

  it("reports an index of 1 when the very first record carried the skill", async () => {
    const session = await parseClaudeTranscript(
      [
        assistantLine({ attributionSkill: "cl-produce" }),
        userLine(),
        assistantLine(),
      ],
      { sessionId: "attribution-first-record" }
    );

    expect(session?.harnessLaunchAttribution).toEqual({
      threadSource: LaunchThreadSource.Unstated,
      firstAttributedSkill: "cl-produce",
      observedSkillCount: 1,
      firstAttributedRecordIndex: 1,
      observedRecordCount: 3,
    });
  });

  it("emits neither position member on a facet that named no skill", async () => {
    const session = await parseClaudeTranscript(
      [userLine({ promptSource: "sdk" }), assistantLine(), userLine()],
      { sessionId: "attribution-positions-without-skill" }
    );
    const facet = session?.harnessLaunchAttribution;

    expect(facet).toEqual({
      threadSource: LaunchThreadSource.Unstated,
      promptSource: "sdk",
    });
    expect(facet && "firstAttributedRecordIndex" in facet).toBe(false);
    expect(facet && "observedRecordCount" in facet).toBe(false);
  });
});

describe("parseClaudeTranscript — position excludes lines the scan skips", () => {
  it("counts neither malformed nor replayed nor blank lines toward the position", async () => {
    const replayed = assistantLine({
      uuid: "u-replay",
      attributionSkill: "cl-produce",
    });
    const session = await parseClaudeTranscript(
      [
        "{ not json at all",
        "null",
        '["a", "list", "is", "legal", "json"]',
        "   ",
        userLine({ uuid: "u-1" }),
        replayed,
        replayed,
        assistantLine({ uuid: "u-2" }),
      ],
      { sessionId: "attribution-skipped-lines" }
    );

    expect(session?.harnessLaunchAttribution?.firstAttributedRecordIndex).toBe(
      2
    );
    expect(session?.harnessLaunchAttribution?.observedRecordCount).toBe(3);
  });

  it("counts every well-formed line when none are skipped", async () => {
    const session = await parseClaudeTranscript(
      [
        userLine({ uuid: "v-1" }),
        assistantLine({ uuid: "v-2", attributionSkill: "cl-produce" }),
        assistantLine({ uuid: "v-3" }),
      ],
      { sessionId: "attribution-no-skips" }
    );

    expect(session?.harnessLaunchAttribution?.firstAttributedRecordIndex).toBe(
      2
    );
    expect(session?.harnessLaunchAttribution?.observedRecordCount).toBe(3);
  });

  it("keeps the index at or below the count on a skip-heavy transcript", async () => {
    const session = await parseClaudeTranscript(
      [
        assistantLine({ uuid: "w-1", attributionSkill: "cl-produce" }),
        "}{",
        "42",
        assistantLine({ uuid: "w-2" }),
      ],
      { sessionId: "attribution-trailing-skips" }
    );

    const facet = session?.harnessLaunchAttribution;
    expect(facet?.firstAttributedRecordIndex).toBe(1);
    expect(facet?.observedRecordCount).toBe(2);
  });
});
