import { PRODUCTION_APP_HOST } from "@repo/analytics/environment";
import { describe, expect, it } from "vitest";
import { bootstrapsFeatureFlags } from "@/lib/analytics/feature-flag-bootstrap";

const STAGE_URL = "https://app.stage.example";
const PRODUCTION_URL = `https://${PRODUCTION_APP_HOST}`;

describe("bootstrapsFeatureFlags", () => {
  it("bootstraps when no suppression signal is set — the production boot", () => {
    expect(bootstrapsFeatureFlags(undefined, "stage", STAGE_URL)).toBe(true);
    expect(
      bootstrapsFeatureFlags(undefined, "production", PRODUCTION_URL)
    ).toBe(true);
    expect(bootstrapsFeatureFlags(undefined, "development", STAGE_URL)).toBe(
      true
    );
    expect(bootstrapsFeatureFlags(undefined, undefined, STAGE_URL)).toBe(true);
  });

  it("suppresses the bootstrap on a target that declares itself non-production", () => {
    expect(bootstrapsFeatureFlags("true", "stage", STAGE_URL)).toBe(false);
    expect(bootstrapsFeatureFlags("true", "development", STAGE_URL)).toBe(
      false
    );
  });

  it("refuses to suppress in production, so a misplaced env var cannot take effect", () => {
    expect(bootstrapsFeatureFlags("true", "production", PRODUCTION_URL)).toBe(
      true
    );
  });

  it("refuses to suppress on the canonical production host even when the deployment declares itself stage", () => {
    expect(bootstrapsFeatureFlags("true", "stage", PRODUCTION_URL)).toBe(true);
    expect(bootstrapsFeatureFlags("true", "development", PRODUCTION_URL)).toBe(
      true
    );
  });

  it("matches the production host exactly, so a lookalike host is still suppressible", () => {
    expect(
      bootstrapsFeatureFlags(
        "true",
        "stage",
        `https://${PRODUCTION_APP_HOST}.preview.stage.example`
      )
    ).toBe(false);
  });

  it("refuses to suppress on an UNDECLARED deployment, failing toward the bootstrap", () => {
    expect(bootstrapsFeatureFlags("true", undefined, STAGE_URL)).toBe(true);
    expect(bootstrapsFeatureFlags("true", "", STAGE_URL)).toBe(true);
    expect(bootstrapsFeatureFlags("true", "preview", STAGE_URL)).toBe(true);
    expect(bootstrapsFeatureFlags("true", "staging", STAGE_URL)).toBe(true);
  });

  it("treats an explicit 'false' and any other signal value as no signal at all", () => {
    expect(bootstrapsFeatureFlags("false", "stage", STAGE_URL)).toBe(true);
    expect(bootstrapsFeatureFlags("TRUE", "stage", STAGE_URL)).toBe(true);
    expect(bootstrapsFeatureFlags("1", "stage", STAGE_URL)).toBe(true);
    expect(bootstrapsFeatureFlags("", "stage", STAGE_URL)).toBe(true);
  });
});
