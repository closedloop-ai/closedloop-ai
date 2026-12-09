import type { TranscriptAccessResponse } from "@repo/api/src/types/desktop-transcripts";
import { createNormalizedSession } from "@repo/lib/harness/types";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, waitFor } from "storybook/test";
import { agentSessionKeys } from "../../hooks/agent-session-keys";
import {
  DOWNLOAD_FIXTURE_FILE,
  DOWNLOAD_FIXTURE_ID,
  DOWNLOAD_FIXTURE_SESSION,
  DOWNLOAD_FIXTURE_URL,
} from "./session-transcript-download-fixture";
import { SessionTranscriptPanel } from "./session-transcript-panel";

const { fileKey, rawSha256 } = DOWNLOAD_FIXTURE_FILE;
const transcriptAccess = {
  sessionId: DOWNLOAD_FIXTURE_ID,
  files: [DOWNLOAD_FIXTURE_FILE],
} satisfies TranscriptAccessResponse;
const getTranscriptAccess = fn(() => transcriptAccess);

const meta = {
  title:
    "Composites/Artifacts/Sessions/Session Detail/Session Transcript Panel",
  component: SessionTranscriptPanel,
  tags: ["stable", "autodocs"],
  argTypes: { session: { control: false } },
  args: { session: DOWNLOAD_FIXTURE_SESSION },
  parameters: { layout: "padded" },
} satisfies Meta<typeof SessionTranscriptPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SkippedLargeResponses: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: `/agent-sessions/${DOWNLOAD_FIXTURE_ID}/transcript`,
          respond: getTranscriptAccess,
        },
      ],
      queryData: [
        [
          agentSessionKeys.transcriptAccess(DOWNLOAD_FIXTURE_ID, fileKey),
          transcriptAccess,
        ],
        [
          agentSessionKeys.transcriptFile(
            DOWNLOAD_FIXTURE_ID,
            fileKey,
            rawSha256
          ),
          {
            kind: "parsed",
            resolved: {
              kind: "ready",
              source: "cloud",
              url: DOWNLOAD_FIXTURE_URL,
            },
            session: {
              ...createNormalizedSession({
                sessionId: DOWNLOAD_FIXTURE_ID,
                messages: [
                  {
                    role: "human",
                    text: "First prompt",
                    timestamp: "2026-07-09T12:00:00.000Z",
                  },
                  {
                    role: "human",
                    text: "Next prompt",
                    timestamp: "2026-07-09T12:00:02.000Z",
                  },
                ],
              }),
              skippedEntries: [{ lineNumber: 2 }, { lineNumber: 4 }],
              sourceSections: { messages: [0, 1], tools: [], subagents: [] },
            },
          },
        ],
      ],
    },
  },
  play: async ({ canvas }) => {
    await waitFor(async () => {
      await expect(getTranscriptAccess).toHaveBeenCalled();
    });
    const first = await canvas.findByText("First prompt");
    const next = canvas.getByText("Next prompt");
    const notices = canvas.getAllByText(
      "Skipped because it contains a large response. Downloading the full transcript is recommended."
    );
    const buttons = canvas.getAllByRole("button", {
      name: "Download transcript",
    });
    await expect(first).toBeVisible();
    await expect(next).toBeVisible();
    await expect(notices).toHaveLength(2);
    await expect(buttons).toHaveLength(2);
    for (const notice of notices) {
      await expect(notice).toBeVisible();
    }
    for (const button of buttons) {
      await expect(button).toBeVisible();
    }
    await expect(first.compareDocumentPosition(buttons[0])).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    await expect(buttons[0].compareDocumentPosition(next)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    await expect(next.compareDocumentPosition(buttons[1])).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  },
};
