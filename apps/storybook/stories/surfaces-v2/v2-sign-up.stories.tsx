import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { SignUpPageContent } from "@/app/(unauthenticated)/sign-up/sign-up-page-content";
import { AuthPage, withClerkState } from "./auth-page";

const meta = {
  title: "Surfaces/Sign In/Sign Up",
  tags: ["stable"],
  render: () => (
    <AuthPage>
      <SignUpPageContent browserRun={null} />
    </AuthPage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("main")).toBeVisible();
    await expect(
      await canvas.findByText((_, element) =>
        Boolean(element?.matches('[data-clerk-hosted="SignUp"]'))
      )
    ).toBeInTheDocument();
  },
};

export const ClerkLoadFailed: Story = {
  decorators: [withClerkState({ status: "error" })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("alert")).toBeVisible();
  },
};

export const Narrow: Story = {
  globals: { viewport: { value: "tablet", isRotated: false } },
};
