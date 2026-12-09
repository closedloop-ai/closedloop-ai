import { Harness } from "@repo/api/src/types/agent-component";
import { AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { HarnessBadge } from "../../components/session-status-badges";
import {
  resolveHarnessDisplayConfig,
  resolveHonestHarnessDisplayConfig,
} from "../harness-labels";

const MULTIPLE_HARNESSES_LABEL = "Multiple harnesses";
const RAW_BOTH_VALUE = "both";

describe("resolveHonestHarnessDisplayConfig", () => {
  it("never returns a Harness member's own raw value as its label", () => {
    for (const harness of Object.values(Harness)) {
      const { label } = resolveHonestHarnessDisplayConfig(harness);
      expect(label).not.toBe(harness);
    }
  });

  it("names the multi-harness rollup rather than echoing the enum", () => {
    expect(resolveHonestHarnessDisplayConfig(Harness.Both).label).toBe(
      MULTIPLE_HARNESSES_LABEL
    );
  });

  it("leaves every single-harness answer exactly as the shipped resolver gives it", () => {
    for (const harness of [Harness.Claude, Harness.Codex, Harness.Opencode]) {
      expect(resolveHonestHarnessDisplayConfig(harness)).toEqual(
        resolveHarnessDisplayConfig(harness)
      );
    }
  });

  it("still echoes the raw value for a harness nobody has mapped", () => {
    expect(resolveHonestHarnessDisplayConfig("kiro").label).toBe("kiro");
  });
});

describe("HarnessBadge", () => {
  it("reads Multiple harnesses when the gate is open", () => {
    render(
      <AppCoreStoryProviders
        enabledFlags={[AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY]}
      >
        <HarnessBadge harness={Harness.Both} />
      </AppCoreStoryProviders>
    );

    expect(screen.getByText(MULTIPLE_HARNESSES_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(RAW_BOTH_VALUE)).toBeNull();
  });

  it("keeps today's raw enum value while the gate is closed", () => {
    render(
      <AppCoreStoryProviders>
        <HarnessBadge harness={Harness.Both} />
      </AppCoreStoryProviders>
    );

    expect(screen.getByText(RAW_BOTH_VALUE)).toBeInTheDocument();
    expect(screen.queryByText(MULTIPLE_HARNESSES_LABEL)).toBeNull();
  });
});
