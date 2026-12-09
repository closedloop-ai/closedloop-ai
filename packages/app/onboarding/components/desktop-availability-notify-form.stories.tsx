import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import {
  DEFAULT_DESKTOP_DOWNLOAD_HREFS,
  DesktopOs,
} from "../lib/desktop-platform-availability";
import { FIXTURE_ACCOUNT } from "../lib/guided-onboarding-fixtures";
import {
  type DesktopAvailabilityNotifyCopy,
  DesktopAvailabilityNotifyForm,
} from "./desktop-availability-notify-form";
import { GuidedOnboardingDialog } from "./guided-onboarding-dialog";

const COPY = {
  emailLabel: "Placeholder: email field label",
  explanation: "Placeholder: what submitting does (no release date)",
  failure: "Placeholder: request failed, try again",
  invalidEmail: "Placeholder: not a valid email address",
  retryLabel: "Placeholder: retry button",
  submitLabel: "Notify me when the Windows app is available",
  submittingLabel: "Placeholder: submitting button",
  successDetail: "Placeholder: what happens next",
  successTitle: "Placeholder: request received",
} as const satisfies DesktopAvailabilityNotifyCopy;

const READER_EMAIL =
  FIXTURE_ACCOUNT.status === "signed-in" ? FIXTURE_ACCOUNT.email : "";

const meta = {
  title: "Composites/Onboarding/Desktop Availability Notify Form",
  tags: ["experimental"],
  component: DesktopAvailabilityNotifyForm,
  parameters: { layout: "padded" },
  args: {
    copy: COPY,
    onSubmit: fn(() => Promise.resolve()),
  },
  argTypes: {
    copy: { control: false },
    defaultEmail: { control: "text" },
    onSubmit: { control: false },
  },
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-sm">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof DesktopAvailabilityNotifyForm>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Initial: Story = {};

export const Prefilled: Story = {
  args: { defaultEmail: READER_EMAIL },
};

export const InvalidEmail: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(
      canvas.getByLabelText(COPY.emailLabel),
      "reader@example"
    );
    await userEvent.click(
      canvas.getByRole("button", { name: COPY.submitLabel })
    );
    await expect(await canvas.findByText(COPY.invalidEmail)).toBeVisible();
    await expect(args.onSubmit).not.toHaveBeenCalled();
  },
};

export const Submitting: Story = {
  args: {
    defaultEmail: READER_EMAIL,
    onSubmit: fn(() => new Promise<void>(() => undefined)),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: COPY.submitLabel })
    );
    await expect(
      await canvas.findByRole("button", { name: COPY.submittingLabel })
    ).toBeDisabled();
  },
};

export const Success: Story = {
  args: { defaultEmail: READER_EMAIL },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: COPY.submitLabel })
    );
    await expect(await canvas.findByRole("status")).toHaveTextContent(
      COPY.successTitle
    );
  },
};

export const SubmissionError: Story = {
  args: {
    defaultEmail: READER_EMAIL,
    onSubmit: fn(() => Promise.reject(new Error("Storybook: request failed"))),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: COPY.submitLabel })
    );
    await expect(await canvas.findByText(COPY.failure)).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: COPY.retryLabel })
    ).toBeEnabled();
  },
};

export const InDownloadStep: Story = {
  parameters: { layout: "fullscreen" },
  render: (args) => (
    <GuidedOnboardingDialog
      brand={<span className="font-semibold">Closedloop.ai</span>}
      desktopMode={false}
      downloadHrefs={DEFAULT_DESKTOP_DOWNLOAD_HREFS}
      installerGapFollowUp={() => (
        <DesktopAvailabilityNotifyForm
          copy={args.copy}
          defaultEmail={READER_EMAIL}
          onSubmit={args.onSubmit}
        />
      )}
      onComplete={() => undefined}
      open
      phase={OnboardingPhase.DownloadDesktop}
      platformOverride={DesktopOs.Windows}
    />
  ),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      await body.findByRole("button", { name: COPY.submitLabel })
    ).toBeVisible();
    await expect(body.getByRole("link", { name: "Contact us" })).toBeVisible();
  },
};
