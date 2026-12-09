import {
  AUTONOMY_TIER_MIN_SCORE,
  type AutonomyTier,
  classifyAutonomyTier,
} from "@repo/api/src/session-autonomy-tiers";
import { describe, expect, it } from "vitest";
import {
  AutonomyLabel,
  deriveAutonomyAndSteering,
  getAutonomyLabel,
} from "./autonomy.js";

describe("Session autonomy scoring", () => {
  it("FEA-3781: splits the session into agent-working and human-attending time", () => {
    const result = deriveAutonomyAndSteering({
      promptTimestamps: [
        "2026-06-16T10:00:00.000Z",
        "2026-06-16T10:10:00.000Z",
        "2026-06-16T10:20:00.000Z",
      ],
      agentActivityTimestamps: [
        "2026-06-16T10:00:30.000Z",
        "2026-06-16T10:04:00.000Z",
        "2026-06-16T10:10:30.000Z",
        "2026-06-16T10:14:00.000Z",
        "2026-06-16T10:20:30.000Z",
        "2026-06-16T10:24:00.000Z",
      ],
    });

    expect(result.steeringEpisodes).toBe(2);
    expect(result.autonomy).toBe(50);
    expect(getAutonomyLabel(result.autonomy)).toBe(AutonomyLabel.Mixed);
  });

  it("FEA-3581/FEA-3781: a single-prompt fast run scores fully agentic", () => {
    const result = deriveAutonomyAndSteering({
      promptTimestamps: ["2026-06-16T10:00:00.000Z"],
      agentActivityTimestamps: [
        "2026-06-16T10:00:30.000Z",
        "2026-06-16T10:01:00.000Z",
        "2026-06-16T10:02:00.000Z",
      ],
    });

    expect(result).toEqual({ autonomy: 100, steeringEpisodes: 0 });
    expect(getAutonomyLabel(result.autonomy)).toBe(AutonomyLabel.Agentic);
  });

  it("FEA-3581/FEA-3781: speed alone does not penalize — same ratio, 10x the duration, same score", () => {
    const fast = deriveAutonomyAndSteering({
      promptTimestamps: [
        "2026-06-16T10:00:00.000Z",
        "2026-06-16T10:02:00.000Z",
      ],
      agentActivityTimestamps: ["2026-06-16T10:01:00.000Z"],
    });
    const slow = deriveAutonomyAndSteering({
      promptTimestamps: [
        "2026-06-16T10:00:00.000Z",
        "2026-06-16T10:20:00.000Z",
      ],
      agentActivityTimestamps: ["2026-06-16T10:10:00.000Z"],
    });

    expect(fast.autonomy).toBe(50);
    expect(slow.autonomy).toBe(50);
  });

  it("FEA-3781: steering is priced THROUGH attended time, with no steering term", () => {
    const lightlySteered = deriveAutonomyAndSteering({
      promptTimestamps: [
        "2026-06-16T10:00:00.000Z",
        "2026-06-16T10:10:00.000Z",
        "2026-06-16T10:20:00.000Z",
      ],
      agentActivityTimestamps: [
        "2026-06-16T10:09:00.000Z",
        "2026-06-16T10:19:00.000Z",
      ],
    });
    const heavilySteered = deriveAutonomyAndSteering({
      promptTimestamps: Array.from({ length: 11 }, (_, index) =>
        new Date(Date.UTC(2026, 5, 16, 10, index * 2)).toISOString()
      ),
      agentActivityTimestamps: Array.from({ length: 10 }, (_, index) =>
        new Date(Date.UTC(2026, 5, 16, 10, index * 2, 30)).toISOString()
      ),
    });

    expect(lightlySteered.steeringEpisodes).toBe(2);
    expect(lightlySteered.autonomy).toBe(90);
    expect(heavilySteered.steeringEpisodes).toBe(10);
    expect(heavilySteered.autonomy).toBe(25);
    expect(
      (lightlySteered.autonomy ?? 0) - (heavilySteered.autonomy ?? 0)
    ).toBeGreaterThanOrEqual(40);
    expect(getAutonomyLabel(heavilySteered.autonomy)).toBe(
      AutonomyLabel.Manual
    );
  });

  it("FEA-3781: idle time is attributed to neither side", () => {
    const result = deriveAutonomyAndSteering({
      promptTimestamps: [
        "2026-06-16T10:00:00.000Z",
        "2026-06-17T09:00:00.000Z",
      ],
      agentActivityTimestamps: ["2026-06-16T10:05:00.000Z"],
    });

    expect(result.autonomy).toBe(14);
  });

  it("FEA-3781: a session that ENDS on a human turn is scored from the work that happened", () => {
    const result = deriveAutonomyAndSteering({
      promptTimestamps: [
        "2026-06-16T10:00:00.000Z",
        "2026-06-16T10:10:00.000Z",
      ],
      agentActivityTimestamps: ["2026-06-16T10:05:00.000Z"],
    });

    expect(result).toEqual({ autonomy: 50, steeringEpisodes: 1 });
  });

  it("FEA-3781: a human who prompted and got no agent work scores 0, not unknown", () => {
    const result = deriveAutonomyAndSteering({
      promptTimestamps: [
        "2026-06-16T10:00:00.000Z",
        "2026-06-16T10:10:00.000Z",
      ],
      agentActivityTimestamps: [],
    });

    expect(result).toEqual({ autonomy: 0, steeringEpisodes: 1 });
    expect(getAutonomyLabel(result.autonomy)).toBe(AutonomyLabel.Manual);
  });

  it("FEA-3781: one prompt plus a same-millisecond scaffolding row scores 0", () => {
    const instant = "2026-06-16T10:00:00.000Z";
    const result = deriveAutonomyAndSteering({
      promptTimestamps: [instant],
      agentActivityTimestamps: [instant],
    });

    expect(result).toEqual({ autonomy: 0, steeringEpisodes: 0 });
  });

  it("attributes an agent row before a prompt at their shared timestamp", () => {
    const result = deriveAutonomyAndSteering({
      promptTimestamps: [
        "2026-06-16T10:00:00.000Z",
        "2026-06-16T10:01:40.000Z",
      ],
      agentActivityTimestamps: ["2026-06-16T10:01:40.000Z"],
    });

    expect(result).toEqual({ autonomy: 100, steeringEpisodes: 1 });
  });

  it("FEA-3781: an empty shell — no prompts, no agent activity — stays unknown", () => {
    const result = deriveAutonomyAndSteering({
      promptTimestamps: [],
      agentActivityTimestamps: [],
    });

    expect(result).toEqual({ autonomy: null, steeringEpisodes: null });
    expect(getAutonomyLabel(result.autonomy)).toBe(AutonomyLabel.Unknown);
  });

  it("FEA-3781: agent activity with no captured prompts stays unknown, not 100", () => {
    const result = deriveAutonomyAndSteering({
      promptTimestamps: [],
      agentActivityTimestamps: [
        "2026-06-16T10:00:00.000Z",
        "2026-06-16T10:05:00.000Z",
      ],
    });

    expect(result).toEqual({ autonomy: null, steeringEpisodes: null });
  });

  it("FEA-2870: a headless run scores fully agentic — its injected prompts are not steering", () => {
    const result = deriveAutonomyAndSteering({
      promptTimestamps: [
        "2026-06-16T10:00:00.000Z",
        "2026-06-16T10:01:00.000Z",
        "2026-06-16T10:02:00.000Z",
        "2026-06-16T10:03:00.000Z",
      ],
      agentActivityTimestamps: ["2026-06-16T10:03:30.000Z"],
      headless: true,
    });

    expect(result).toEqual({ autonomy: 100, steeringEpisodes: 0 });
    expect(getAutonomyLabel(result.autonomy)).toBe(AutonomyLabel.Agentic);
  });

  it("FEA-2870/FEA-3781: an identically-shaped INTERACTIVE run does not score 100", () => {
    const result = deriveAutonomyAndSteering({
      promptTimestamps: [
        "2026-06-16T10:00:00.000Z",
        "2026-06-16T10:01:00.000Z",
        "2026-06-16T10:02:00.000Z",
        "2026-06-16T10:03:00.000Z",
      ],
      agentActivityTimestamps: ["2026-06-16T10:03:30.000Z"],
    });

    expect(result).toEqual({ autonomy: 14, steeringEpisodes: 0 });
  });

  it("FEA-3781: the label vocabulary agrees with the canonical tier boundaries", () => {
    const expected: Record<AutonomyTier, AutonomyLabel> = {
      unknown: AutonomyLabel.Unknown,
      guided: AutonomyLabel.Manual,
      mixed: AutonomyLabel.Mixed,
      high: AutonomyLabel.Agentic,
    };
    for (const score of [
      null,
      0,
      AUTONOMY_TIER_MIN_SCORE.mixed - 1,
      AUTONOMY_TIER_MIN_SCORE.mixed,
      AUTONOMY_TIER_MIN_SCORE.high - 1,
      AUTONOMY_TIER_MIN_SCORE.high,
      100,
    ]) {
      expect(getAutonomyLabel(score)).toBe(
        expected[classifyAutonomyTier(score)]
      );
    }
    expect(getAutonomyLabel(50)).toBe(AutonomyLabel.Mixed);
    expect(getAutonomyLabel(25)).toBe(AutonomyLabel.Manual);
    expect(getAutonomyLabel(95)).toBe(AutonomyLabel.Agentic);
  });

  it("FEA-3781: an agent reply BETWEEN two prompts in one burst is still counted", () => {
    const result = deriveAutonomyAndSteering({
      promptTimestamps: [
        "2026-06-16T10:00:00.000Z",
        "2026-06-16T10:01:00.000Z",
      ],
      agentActivityTimestamps: ["2026-06-16T10:00:30.000Z"],
    });

    expect(result.autonomy).toBe(50);
    expect(result.steeringEpisodes).toBe(0);
  });

  it("FEA-3781: a multi-prompt burst with no reply is all attended, not agent work", () => {
    const result = deriveAutonomyAndSteering({
      promptTimestamps: [
        "2026-06-16T10:00:00.000Z",
        "2026-06-16T10:00:30.000Z",
        "2026-06-16T10:01:00.000Z",
      ],
      agentActivityTimestamps: ["2026-06-16T10:02:00.000Z"],
    });

    expect(result.autonomy).toBe(50);
  });

  it("FEA-3781: a session still in flight reports unknown, not a hard 0", () => {
    const live = deriveAutonomyAndSteering({
      promptTimestamps: ["2026-06-16T10:00:00.000Z"],
      agentActivityTimestamps: [],
      sessionEnded: false,
    });
    const finished = deriveAutonomyAndSteering({
      promptTimestamps: ["2026-06-16T10:00:00.000Z"],
      agentActivityTimestamps: [],
      sessionEnded: true,
    });

    expect(live).toEqual({ autonomy: null, steeringEpisodes: 0 });
    expect(getAutonomyLabel(live.autonomy)).toBe(AutonomyLabel.Unknown);
    expect(finished).toEqual({ autonomy: 0, steeringEpisodes: 0 });
  });

  it("FEA-3781: a headless run with no MEASURABLE work is still fully agentic, not 0", () => {
    const instant = "2026-06-16T10:00:00.000Z";
    const result = deriveAutonomyAndSteering({
      promptTimestamps: [instant],
      agentActivityTimestamps: [instant],
      headless: true,
    });

    expect(result).toEqual({ autonomy: 100, steeringEpisodes: 0 });
    expect(
      deriveAutonomyAndSteering({
        promptTimestamps: [instant],
        agentActivityTimestamps: [instant],
      })
    ).toEqual({ autonomy: 0, steeringEpisodes: 0 });
  });

  it("FEA-3781: a headless run with no timestamps at all is unknown, not 100", () => {
    const result = deriveAutonomyAndSteering({
      promptTimestamps: [],
      agentActivityTimestamps: [],
      headless: true,
    });

    expect(result).toEqual({ autonomy: null, steeringEpisodes: null });
  });
});
