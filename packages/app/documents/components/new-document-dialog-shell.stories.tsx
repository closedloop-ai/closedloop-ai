import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import type { Meta, StoryObj } from "@storybook/react";
import { AlertCircleIcon } from "lucide-react";
import { NewDocumentDialogShell } from "./new-document-dialog-shell";

const FAILURE_ALERT_ID = "new-document-create-failure";

const meta = {
  title: "Composites v1.0/Documents/New Document Dialog Shell",
  tags: ["deprecated"],
  component: NewDocumentDialogShell,
  parameters: { layout: "centered" },
  args: {
    open: true,
    onOpenChange: () => undefined,
    onDismiss: () => undefined,
    title: "",
    onTitleChange: () => undefined,
    onSubmit: (event) => event.preventDefault(),
    isSaving: false,
    submitLabel: "Create Document",
  },
} satisfies Meta<typeof NewDocumentDialogShell>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Idle: Story = {};

export const Ready: Story = {
  args: { title: "Team Handbook" },
};

export const Saving: Story = {
  args: { title: "Team Handbook", isSaving: true },
};

export const Refused: Story = {
  args: {
    title: "Team Handbook",
    submitLabel: "Try again",
    failureId: FAILURE_ALERT_ID,
    failure: (
      <Alert id={FAILURE_ALERT_ID} variant="error">
        <AlertCircleIcon />
        <AlertTitle>Couldn't create this document</AlertTitle>
        <AlertDescription>
          Only admins can create documents here
        </AlertDescription>
      </Alert>
    ),
  },
};

export const TimedOut: Story = {
  args: {
    title: "Team Handbook",
    submitLabel: "Try again",
    failureId: FAILURE_ALERT_ID,
    failure: (
      <Alert id={FAILURE_ALERT_ID} variant="error">
        <AlertCircleIcon />
        <AlertTitle>We stopped waiting</AlertTitle>
        <AlertDescription>
          This took longer than expected, so we stopped waiting for a response.
          It may still be finishing.
          <ul className="mt-2 list-disc space-y-1 pl-4">
            <li>Give it a moment, then refresh to see whether it completed.</li>
            <li>Try again if nothing changed.</li>
          </ul>
        </AlertDescription>
      </Alert>
    ),
  },
};
