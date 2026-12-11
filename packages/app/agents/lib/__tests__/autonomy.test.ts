import { describe, expect, it } from "vitest";
import {
  type AutonomyTier,
  getAutonomyLabel,
  getAutonomyShortLabel,
  getAutonomyTier,
} from "../autonomy";

type Case = {
  value: number | null | undefined;
  tier: AutonomyTier;
  label: string;
  shortLabel: string;
};

const cases: Case[] = [
  {
    value: null,
    tier: "unknown",
    label: "Unknown autonomy",
    shortLabel: "Unknown",
  },
  {
    value: undefined,
    tier: "unknown",
    label: "Unknown autonomy",
    shortLabel: "Unknown",
  },
  { value: 0, tier: "guided", label: "Guided autonomy", shortLabel: "Guided" },
  { value: 34, tier: "guided", label: "Guided autonomy", shortLabel: "Guided" },
  { value: 35, tier: "mixed", label: "Mixed autonomy", shortLabel: "Mixed" },
  { value: 50, tier: "mixed", label: "Mixed autonomy", shortLabel: "Mixed" },
  { value: 69, tier: "mixed", label: "Mixed autonomy", shortLabel: "Mixed" },
  { value: 70, tier: "high", label: "High autonomy", shortLabel: "High" },
  { value: 100, tier: "high", label: "High autonomy", shortLabel: "High" },
];

describe("autonomy classification", () => {
  it.each(cases)(
    "value $value → $tier",
    ({ value, tier, label, shortLabel }) => {
      expect(getAutonomyTier(value)).toBe(tier);
      expect(getAutonomyLabel(value)).toBe(label);
      expect(getAutonomyShortLabel(value)).toBe(shortLabel);
    }
  );
});
