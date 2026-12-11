import { DesktopSignInProvider } from "@repo/api/src/types/desktop-authorize-url";
import { Button } from "@repo/design-system/components/ui/button";
import type { Meta, StoryObj } from "@storybook/react";
import { AuthTransitionPanel } from "./auth-transition-panel";

const meta: Meta<typeof AuthTransitionPanel> = {
  component: AuthTransitionPanel,
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-sm py-8">
        <Story />
      </div>
    ),
  ],
  tags: ["deprecated", "autodocs"],
  title: "Composites v1.0/Onboarding/Auth Transition Panel",
};

export default meta;

type Story = StoryObj<typeof AuthTransitionPanel>;

export const Redirecting: Story = {
  args: {
    busy: true,
    provider: DesktopSignInProvider.GitHub,
    title: "Taking you to GitHub",
  },
};

export const RedirectingToGoogle: Story = {
  args: {
    busy: true,
    provider: DesktopSignInProvider.Google,
    title: "Taking you to Google",
  },
};

export const FinishingSignIn: Story = {
  args: {
    busy: true,
    provider: DesktopSignInProvider.GitHub,
    title: "Finishing sign-in",
  },
};

export const CouldNotOpenGitHub: Story = {
  args: {
    action: (
      <Button asChild className="w-full">
        <a href="/sign-in">Continue to sign in</a>
      </Button>
    ),
    description:
      "Your desktop app is still waiting. Sign in and pick GitHub to finish connecting.",
    provider: DesktopSignInProvider.GitHub,
    title: "We couldn't open GitHub",
  },
};

export const TitleOnly: Story = {
  args: { title: "Returning to desktop" },
};
