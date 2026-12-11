import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import {
  DELETION_REQUEST_STATUS,
  type DeletionRequest,
  DeletionRequestTracker,
  type DeletionRequestTrackerCopy,
} from "./deletion-request-tracker";

const PLACEHOLDER_COPY: DeletionRequestTrackerCopy = {
  pendingLabel: "Placeholder: pending label",
  completedLabel: "Placeholder: completed label",
  failedLabel: "Placeholder: failed label",
  unavailableLabel: "Placeholder: unavailable label",
  unavailableExplanation: "Placeholder: unavailable explanation",
  retryLabel: "Placeholder: retry label",
};

const PENDING: DeletionRequest = {
  status: DELETION_REQUEST_STATUS.PENDING,
  detail: "Placeholder: pending evidence",
};

const COMPLETED_VERIFIED: DeletionRequest = {
  status: DELETION_REQUEST_STATUS.COMPLETED,
  verified: true,
  evidence: "Placeholder: verified completion evidence",
};

const FAILED: DeletionRequest = {
  status: DELETION_REQUEST_STATUS.FAILED,
  detail: "Placeholder: failure evidence",
};

const UNAVAILABLE: DeletionRequest = {
  status: DELETION_REQUEST_STATUS.UNAVAILABLE,
};

const COMPLETED_UNVERIFIED = {
  status: DELETION_REQUEST_STATUS.COMPLETED,
  evidence: "Placeholder: unverified completion evidence",
} as unknown as DeletionRequest;

const REQUEST_FIXTURES = {
  pending: PENDING,
  completedVerified: COMPLETED_VERIFIED,
  failed: FAILED,
  unavailable: UNAVAILABLE,
  completedUnverified: COMPLETED_UNVERIFIED,
} satisfies Record<string, DeletionRequest>;

type RequestFixture = keyof typeof REQUEST_FIXTURES;

const requestArg = (key: RequestFixture) => key as unknown as DeletionRequest;

const meta = {
  title: "Composites/Shared/Data Controls/Deletion Request Tracker",
  tags: ["experimental"],
  component: DeletionRequestTracker,
  args: {
    request: requestArg("pending"),
    copy: PLACEHOLDER_COPY,
    onRetry: fn(),
    isRetrying: false,
  },
  argTypes: {
    request: {
      control: "select",
      options: [
        "pending",
        "completedVerified",
        "failed",
        "unavailable",
        "completedUnverified",
      ],
      mapping: REQUEST_FIXTURES,
      description:
        "The request as the backend reports it. Completed needs `verified: true`.",
    },
    copy: {
      control: false,
      description: "Every visible string, from the host.",
    },
    isRetrying: {
      control: "boolean",
      description: "A retry is in flight; the retry control is disabled.",
    },
    onRetry: { control: false },
  },
} satisfies Meta<typeof DeletionRequestTracker>;

export default meta;

type Story = StoryObj<typeof meta>;

const DARK = { globals: { theme: "dark" } } as const;

export const Pending: Story = {};

export const Unavailable: Story = {
  args: { request: requestArg("unavailable") },
};

export const UnavailableDark: Story = {
  ...DARK,
  args: { request: requestArg("unavailable") },
};

export const CompletedVerified: Story = {
  args: { request: requestArg("completedVerified") },
};

export const Failed: Story = {
  args: { request: requestArg("failed") },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: PLACEHOLDER_COPY.retryLabel })
    );
    await expect(args.onRetry).toHaveBeenCalledTimes(1);
  },
};

export const FailedRetrying: Story = {
  args: { request: requestArg("failed"), isRetrying: true },
};

export const UnverifiedCompletionStaysPending: Story = {
  args: { request: requestArg("completedUnverified") },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("status", { name: PLACEHOLDER_COPY.pendingLabel })
    ).toBeInTheDocument();
    await expect(
      canvas.queryByText(PLACEHOLDER_COPY.completedLabel)
    ).not.toBeInTheDocument();
  },
};

export const PendingDark: Story = { ...DARK };

export const CompletedVerifiedDark: Story = {
  ...DARK,
  args: { request: requestArg("completedVerified") },
};

export const FailedDark: Story = {
  ...DARK,
  args: { request: requestArg("failed") },
};
