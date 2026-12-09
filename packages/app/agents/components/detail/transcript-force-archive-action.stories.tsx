import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import type {
  ForceArchiveOversizedResult,
  TranscriptBytesTransport,
} from "../../data-source/transcript-bytes-transport";
import { TranscriptBytesTransportProvider } from "../../data-source/transcript-bytes-transport";
import { TranscriptForceArchiveAction } from "./transcript-force-archive-action";

const transcriptTransportDecorator: Decorator = (Story, context) => (
  <TranscriptBytesTransportProvider
    transport={
      (context.parameters.transcriptTransport ??
        webTransport()) as TranscriptBytesTransport
    }
  >
    <div className="flex justify-center">
      <Story />
    </div>
  </TranscriptBytesTransportProvider>
);

const FORCE_BUTTON_NAME = "Sync this transcript anyway";

const meta = {
  title: "Composites v1.0/Agents/Detail/Transcript Force Archive Action",
  component: TranscriptForceArchiveAction,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  decorators: [transcriptTransportDecorator],
  args: {
    externalSessionId: "ext-session-1",
    fileKey: "main",
    onArchived: fn(),
  },
} satisfies Meta<typeof TranscriptForceArchiveAction>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WebSurfaceRendersNothing: Story = {
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole("button", { name: FORCE_BUTTON_NAME })
    ).not.toBeInTheDocument();
  },
};

export const MissingHarnessIdentity: Story = {
  parameters: {
    transcriptTransport: desktopTransport(() => neverSettles()),
    controls: { include: ["fileKey", "onArchived"] },
  },
  render: (args) => (
    <TranscriptForceArchiveAction
      externalSessionId={undefined}
      fileKey={args.fileKey}
      onArchived={args.onArchived}
    />
  ),
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole("button", { name: FORCE_BUTTON_NAME })
    ).not.toBeInTheDocument();
  },
};

export const Idle: Story = {
  parameters: {
    transcriptTransport: desktopTransport(() =>
      Promise.resolve({ kind: "noop" })
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: FORCE_BUTTON_NAME })
    ).toBeEnabled();
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

export const Pending: Story = {
  parameters: { transcriptTransport: desktopTransport(() => neverSettles()) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: FORCE_BUTTON_NAME })
    );
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: FORCE_BUTTON_NAME })
      ).toBeDisabled()
    );
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

export const UploadedAndCaughtUp: Story = {
  parameters: {
    transcriptTransport: desktopTransport(() =>
      Promise.resolve({ caughtUp: true, kind: "uploaded" })
    ),
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: FORCE_BUTTON_NAME })
    );
    await waitFor(() => expect(args.onArchived).toHaveBeenCalled());
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

export const AlreadyArchived: Story = {
  parameters: {
    transcriptTransport: desktopTransport(() =>
      Promise.resolve({ kind: "noop" })
    ),
  },
  play: async ({ args, canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: FORCE_BUTTON_NAME })
    );
    await waitFor(() => expect(args.onArchived).toHaveBeenCalled());
  },
};

export const UploadStartedNotCaughtUp: Story = {
  parameters: {
    transcriptTransport: desktopTransport(() =>
      Promise.resolve({ caughtUp: false, kind: "uploaded" })
    ),
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: FORCE_BUTTON_NAME })
    );
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "This transcript will appear here once the upload finishes."
      )
    );
    await expect(args.onArchived).not.toHaveBeenCalled();
  },
};

export const RetryableFailure: Story = {
  parameters: {
    transcriptTransport: desktopTransport(() =>
      Promise.resolve({ kind: "failed", reason: "gateway_timeout" })
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: FORCE_BUTTON_NAME })
    );
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent("You can try again.")
    );
    await expect(
      canvas.getByRole("button", { name: FORCE_BUTTON_NAME })
    ).toBeEnabled();
  },
};

export const PermanentFailure: Story = {
  parameters: {
    transcriptTransport: desktopTransport(() =>
      Promise.resolve({ kind: "permanent", reason: "exceeds_hard_limit" })
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: FORCE_BUTTON_NAME })
    );
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "It will stay on the machine where the session ran."
      )
    );
  },
};

export const SyncUnavailable: Story = {
  parameters: {
    transcriptTransport: desktopTransport(() =>
      Promise.resolve({ kind: "unavailable" })
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: FORCE_BUTTON_NAME })
    );
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "History sync is currently unavailable."
      )
    );
  },
};

export const NoLongerQueued: Story = {
  parameters: {
    transcriptTransport: desktopTransport(() =>
      Promise.resolve({ kind: "notFound" })
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: FORCE_BUTTON_NAME })
    );
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "This transcript is no longer queued for syncing."
      )
    );
  },
};

export const TransportRejects: Story = {
  parameters: {
    transcriptTransport: desktopTransport(() =>
      Promise.reject(new Error("gateway bridge closed"))
    ),
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: FORCE_BUTTON_NAME })
    );
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: FORCE_BUTTON_NAME })
      ).toBeEnabled()
    );
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
    await expect(args.onArchived).not.toHaveBeenCalled();
  },
};

function webTransport(): TranscriptBytesTransport {
  return {
    resolveFetchUrl: () =>
      Promise.resolve({
        kind: "ready",
        source: "cloud",
        url: "https://transcripts.example.com/story-fixture",
      }),
    supportsLocalFallback: false,
  };
}

function desktopTransport(
  force: () => Promise<ForceArchiveOversizedResult>
): TranscriptBytesTransport {
  return {
    forceArchiveOversized: force,
    resolveFetchUrl: () =>
      Promise.resolve({
        kind: "ready",
        source: "local",
        url: "app://renderer/transcripts/story-fixture",
      }),
    supportsLocalFallback: true,
  };
}

function neverSettles(): Promise<ForceArchiveOversizedResult> {
  return new Promise<ForceArchiveOversizedResult>(() => undefined);
}
