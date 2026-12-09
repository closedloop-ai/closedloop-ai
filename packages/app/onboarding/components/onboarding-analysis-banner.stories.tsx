import type { Meta, StoryObj } from "@storybook/react";
import type { ComponentProps, CSSProperties } from "react";
import { expect, within } from "storybook/test";
import { OnboardingAnalysisBanner } from "./onboarding-analysis-banner";

function BannerHost(props: ComponentProps<typeof OnboardingAnalysisBanner>) {
  return (
    <div
      className="relative h-24"
      style={{ "--sidebar-width": "0px" } as CSSProperties}
    >
      <OnboardingAnalysisBanner {...props} />
    </div>
  );
}

const meta: Meta<typeof BannerHost> = {
  args: { active: true },
  component: BannerHost,
  parameters: { layout: "fullscreen" },
  tags: ["deprecated", "autodocs"],
  title: "Composites v1.0/Onboarding/Onboarding Analysis Banner",
};

export default meta;

type Story = StoryObj<typeof BannerHost>;

export const Measured: Story = {
  args: { analyzed: 261, found: 270, percent: 97 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    await expect(canvas.getByText("261 / 270")).toBeVisible();
  },
};

export const CountsUnknown: Story = {
  args: { analyzed: null, found: null, percent: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    await expect(canvas.getByText("Analyzing session records")).toBeVisible();
    await expect(canvas.queryByText("/")).toBeNull();
  },
};

export const HalfMeasured: Story = {
  args: { analyzed: 41, found: null, percent: 30 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    await expect(canvas.queryByText("41")).toBeNull();
  },
};
