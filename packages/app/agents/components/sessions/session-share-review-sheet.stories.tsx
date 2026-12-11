import {
  SessionShareReviewSheet,
  type SessionShareReviewSheetCopy,
  type ShareDataPreviewItem,
  ShareReviewOutcome,
  uploadStateAfterShareReview,
} from "@repo/app/agents/components/sessions/session-share-review-sheet";
import { SessionSyncStatusBadge } from "@repo/app/agents/components/sessions/session-sync-status-badge";
import { ShareAudience } from "@repo/app/shared/lib/share-audience";
import { SessionUploadState } from "@repo/app/shared/lib/upload-state";
import { Button } from "@repo/design-system/components/ui/button";
import type { Meta, StoryObj } from "@storybook/react";
import { useRef, useState } from "react";
import { expect, fn, screen, userEvent, waitFor } from "storybook/test";

const STORY_COPY: SessionShareReviewSheetCopy = {
  title: "Placeholder: sheet title",
  description: "Placeholder: sheet description",
  previewHeading: "Placeholder: data preview heading",
  audienceHeading: "Placeholder: audience heading",
  audienceLabel: {
    [ShareAudience.OnlyMe]: "Placeholder: only-me audience label",
    [ShareAudience.Organization]: "Placeholder: organization audience label",
  },
  visibilityStatement: {
    [ShareAudience.OnlyMe]: "Placeholder: only-me visibility statement",
    [ShareAudience.Organization]:
      "Placeholder: organization visibility statement",
  },
  confirmLabel: "Placeholder: confirm label",
  cancelLabel: "Cancel",
};

const STORY_PREVIEW: readonly ShareDataPreviewItem[] = [
  {
    id: "transcript",
    label: "Placeholder: data row 1 label",
    detail: "Placeholder: data row 1 detail",
  },
  {
    id: "metadata",
    label: "Placeholder: data row 2 label",
    detail: "Placeholder: data row 2 detail",
  },
  { id: "diff", label: "Placeholder: data row 3 label" },
];

const meta = {
  title: "Composites/Artifacts/Sessions/Session Share Review Sheet",
  tags: ["experimental"],
  component: SessionShareReviewSheet,
  parameters: { layout: "fullscreen" },
  args: {
    open: true,
    copy: STORY_COPY,
    previewItems: STORY_PREVIEW,
    onCancel: fn(),
    onConfirm: fn(),
    returnFocusRef: { current: null },
  },
  argTypes: {
    open: { control: "boolean", description: "Whether the sheet is open." },
    copy: {
      control: false,
      description: "Every string the sheet shows. Supplied by the host.",
    },
    previewItems: {
      control: false,
      description: "The rows of data that will upload. Supplied by the host.",
    },
    onCancel: {
      control: false,
      description:
        "Cancel, Escape, the close button or an overlay click. The session stays local-only.",
    },
    onConfirm: {
      control: false,
      description:
        "Confirm, with the selected audience. The session moves to uploading.",
    },
    returnFocusRef: {
      control: false,
      description:
        "The control that opened the review. Focus returns to it on every close.",
    },
  },
} satisfies Meta<typeof SessionShareReviewSheet>;

export default meta;

type Story = StoryObj<typeof meta>;

const DARK = { globals: { theme: "dark" } } as const;

export const Default: Story = {
  play: async ({ args }) => {
    const sheet = await screen.findByTestId("session-share-review-sheet");
    await expect(sheet).toBeVisible();
    await expect(
      screen.getByTestId("session-share-visibility")
    ).toHaveTextContent(STORY_COPY.visibilityStatement[ShareAudience.OnlyMe]);
    await userEvent.click(
      screen.getByRole("button", { name: STORY_COPY.confirmLabel })
    );
    await expect(args.onConfirm).toHaveBeenCalledWith(ShareAudience.OnlyMe);
  },
};

export const OrganizationAudience: Story = {
  play: async ({ args }) => {
    await userEvent.click(
      await screen.findByRole("radio", {
        name: STORY_COPY.audienceLabel[ShareAudience.Organization],
      })
    );
    await expect(
      screen.getByTestId("session-share-visibility")
    ).toHaveTextContent(
      STORY_COPY.visibilityStatement[ShareAudience.Organization]
    );
    await userEvent.click(
      screen.getByRole("button", { name: STORY_COPY.confirmLabel })
    );
    await expect(args.onConfirm).toHaveBeenCalledWith(
      ShareAudience.Organization
    );
  },
};

export const Cancelled: Story = {
  args: { onCancel: fn(), onConfirm: fn() },
  play: async ({ args }) => {
    await userEvent.click(
      await screen.findByRole("button", { name: STORY_COPY.cancelLabel })
    );
    await expect(args.onCancel).toHaveBeenCalledTimes(1);
    await expect(args.onConfirm).not.toHaveBeenCalled();
  },
};

const FLOW_BADGE_LABEL = {
  [SessionUploadState.LocalOnly]: "Placeholder: local-only label",
  [SessionUploadState.Uploading]: "Placeholder: uploading label",
};
const FLOW_OPEN_LABEL = "Placeholder: open share review label";

function ShareFlowDemo() {
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  const [uploadState, setUploadState] = useState(
    uploadStateAfterShareReview(ShareReviewOutcome.Cancelled)
  );
  const end = (outcome: ShareReviewOutcome) => {
    setUploadState(uploadStateAfterShareReview(outcome));
    setOpen(false);
  };
  return (
    <div className="flex items-center gap-3 p-6">
      <SessionSyncStatusBadge
        label={FLOW_BADGE_LABEL[uploadState]}
        uploadState={uploadState}
      />
      <Button
        onClick={() => setOpen(true)}
        ref={openerRef}
        type="button"
        variant="outline"
      >
        {FLOW_OPEN_LABEL}
      </Button>
      <SessionShareReviewSheet
        copy={STORY_COPY}
        onCancel={() => end(ShareReviewOutcome.Cancelled)}
        onConfirm={() => end(ShareReviewOutcome.Confirmed)}
        open={open}
        previewItems={STORY_PREVIEW}
        returnFocusRef={openerRef}
      />
    </div>
  );
}

export const ShareFlow: Story = {
  render: () => <ShareFlowDemo />,
  play: async ({ canvasElement }) => {
    const badge = () =>
      canvasElement.querySelector('[data-testid="session-upload-state-badge"]');
    const openButton = () =>
      screen.getByRole("button", { name: FLOW_OPEN_LABEL });
    const closedWithFocusOnOpener = async () => {
      await waitFor(() =>
        expect(
          screen.queryByTestId("session-share-review-sheet")
        ).not.toBeInTheDocument()
      );
      await waitFor(() => expect(openButton()).toHaveFocus());
    };

    await expect(badge()).toHaveAttribute(
      "data-state",
      SessionUploadState.LocalOnly
    );

    await userEvent.click(openButton());
    await userEvent.click(
      await screen.findByRole("button", { name: STORY_COPY.cancelLabel })
    );
    await waitFor(() =>
      expect(badge()).toHaveAttribute(
        "data-state",
        SessionUploadState.LocalOnly
      )
    );
    await closedWithFocusOnOpener();

    await userEvent.click(openButton());
    await screen.findByTestId("session-share-review-sheet");
    await userEvent.keyboard("{Escape}");
    await closedWithFocusOnOpener();
    await expect(badge()).toHaveAttribute(
      "data-state",
      SessionUploadState.LocalOnly
    );

    await userEvent.click(openButton());
    await userEvent.click(
      await screen.findByRole("button", { name: STORY_COPY.confirmLabel })
    );
    await waitFor(() =>
      expect(badge()).toHaveAttribute(
        "data-state",
        SessionUploadState.Uploading
      )
    );
    await closedWithFocusOnOpener();
  },
};

export const DefaultDark: Story = { ...Default, ...DARK, play: undefined };

export const OrganizationAudienceDark: Story = {
  ...OrganizationAudience,
  ...DARK,
};

const LONG_CANCEL_LABEL = "Placeholder: cancel share";
const LONG_CONFIRM_LABEL = "Placeholder: confirm share";

export const LongFooterLabels: Story = {
  args: {
    copy: {
      ...STORY_COPY,
      cancelLabel: LONG_CANCEL_LABEL,
      confirmLabel: LONG_CONFIRM_LABEL,
    },
  },
  play: async () => {
    await expect(
      await screen.findByRole("button", { name: LONG_CANCEL_LABEL })
    ).toBeVisible();
  },
};
