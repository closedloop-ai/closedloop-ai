import { tmpdir } from "node:os";
import path from "node:path";
import { Dialog } from "@closedloop-ai/design-system/components/ui/dialog";
import { GuidedOnboardingWelcomeStep } from "@repo/app/onboarding/components/guided-onboarding-welcome-step";
import { harnessDisplayLabel } from "@repo/app/onboarding/lib/harness-display-label";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { GROK_SESSION_COLLECTION_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { Harness } from "@repo/lib/harness/types";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { defaultCollectors } from "../../../../main/collectors/engine/default-collectors.js";

afterEach(() => {
  cleanup();
});

describe("the Desktop Welcome consent line", () => {
  it.each([{ grokEnabled: true }, { grokEnabled: false }])(
    "names exactly the sources the boot collectors scan, in registry order (Grok key on: $grokEnabled)",
    ({ grokEnabled }) => {
      const roster = defaultCollectors(
        { stateDir: path.join(tmpdir(), "iss-11346-consent-roster") },
        () => undefined
      ).filter((collector) => grokEnabled || collector.key !== Harness.Grok);
      const scanned = new Intl.ListFormat("en", {
        style: "long",
        type: "conjunction",
      }).format(roster.map((collector) => harnessDisplayLabel(collector.key)));
      const adapter = {
        useFeatureFlagEnabled: (key: string) =>
          key === GROK_SESSION_COLLECTION_FEATURE_FLAG_KEY && grokEnabled,
      };

      render(
        <FeatureFlagAdapterProvider adapter={adapter}>
          <Dialog open>
            <GuidedOnboardingWelcomeStep
              brand={<span>Closedloop</span>}
              desktopMode
              onStart={() => undefined}
              privacyHref="https://example.test/privacy"
            />
          </Dialog>
        </FeatureFlagAdapterProvider>
      );

      const privacy = screen.getByText("Privacy:").parentElement?.textContent;
      expect(privacy).toContain(`Only your ${scanned} sessions are analyzed.`);
    }
  );
});
