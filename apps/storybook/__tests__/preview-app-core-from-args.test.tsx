import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { composeStory } from "@storybook/react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const PROBE_FLAG = "preview-app-core-from-args-probe";
const ON = "on";
const OFF = "off";

describe("preview appCoreFromArgs", () => {
  it("configures the harness from the story's args", () => {
    render(<Probe flag={ON} />);

    expect(screen.getByTestId("probe-flag")).toHaveTextContent(ON);
  });

  it("remounts the harness when an arg changes", () => {
    const { rerender } = render(<Probe flag={OFF} />);
    expect(screen.getByTestId("probe-flag")).toHaveTextContent(OFF);

    rerender(<Probe flag={ON} />);

    expect(screen.getByTestId("probe-flag")).toHaveTextContent(ON);
  });
});

type ProbeFlag = typeof ON | typeof OFF;

function FlagProbe(_props: Readonly<{ flag: ProbeFlag }>) {
  return (
    <output data-testid="probe-flag">
      {useFeatureFlagEnabledOptional(PROBE_FLAG) ? ON : OFF}
    </output>
  );
}

const Probe = composeStory(
  { args: { flag: OFF } },
  {
    title: "Tests/Preview appCoreFromArgs",
    component: FlagProbe,
    parameters: {
      appCoreFromArgs: ({ flag }: { flag: ProbeFlag }) => ({
        enabledFlags: flag === ON ? [PROBE_FLAG] : [],
      }),
    },
  }
);
