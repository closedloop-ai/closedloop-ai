import type { SyncedAgentSessionAgent } from "@repo/api/src/types/agent-session";
import {
  TranscriptAvailability,
  type TranscriptAvailabilitySummary,
} from "@repo/api/src/types/desktop-transcripts";
import type { Meta, StoryObj } from "@storybook/react";
import { withTranscriptFileParam } from "../../lib/session-transcript-href";
import { TranscriptFileSwitcher } from "./transcript-file-switcher";

const SESSION_HREF = "/sessions/session-1";

function file(
  fileKey: string,
  availability: TranscriptAvailability = TranscriptAvailability.Available
): TranscriptAvailabilitySummary {
  return {
    fileKey,
    availability,
    uploadedAt: "2026-08-01T12:00:00.000Z",
    permanentFailureReason: null,
  };
}

function sidechains(count: number): TranscriptAvailabilitySummary[] {
  return Array.from({ length: count }, (_unused, index) =>
    file(`subagent:agent-${index + 1}`)
  );
}

const SUBAGENT_TYPES = [
  "code-reviewer",
  "test-engineer",
  "explorer",
  "design-critic",
  "database-architect",
  "api-architect",
  "security-privacy",
  "devops-architect",
  "typescript-expert",
];

function agents(count: number): SyncedAgentSessionAgent[] {
  return Array.from(
    { length: count },
    (_unused, index) =>
      ({
        externalAgentId: `agent-${index + 1}`,
        name: SUBAGENT_TYPES[index % SUBAGENT_TYPES.length],
        status: "completed",
        type: "subagent",
        parentExternalAgentId: "agent-main",
        subagentType: SUBAGENT_TYPES[index % SUBAGENT_TYPES.length],
      }) as SyncedAgentSessionAgent
  );
}

const meta = {
  title: "Composites v1.0/Agents/Detail/Transcript File Switcher",
  component: TranscriptFileSwitcher,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    activeFileKey: "main",
    buildHref: (fileKey: string) =>
      withTranscriptFileParam(SESSION_HREF, fileKey),
  },
} satisfies Meta<typeof TranscriptFileSwitcher>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Collapsed: Story = {
  args: {
    files: [file("main"), ...sidechains(9)],
    subagentCount: 9,
  },
};

export const NamedSidechains: Story = {
  args: {
    agents: agents(9),
    files: [file("main"), ...sidechains(9)],
    subagentCount: 9,
  },
};

export const CountShortfall: Story = {
  args: {
    files: [file("main"), ...sidechains(9)],
    subagentCount: 12,
  },
};

export const CountSurplus: Story = {
  args: {
    files: [file("main"), ...sidechains(9)],
    subagentCount: 3,
  },
};

export const UnreadableSidechains: Story = {
  args: {
    files: [
      file("main"),
      ...sidechains(3),
      file("subagent:agent-5", TranscriptAvailability.UploadPending),
      file("subagent:agent-6", TranscriptAvailability.UploadFailed),
      file("subagent:agent-7", TranscriptAvailability.Missing),
      file("subagent:agent-8", TranscriptAvailability.PermanentlyUnavailable),
    ],
    subagentCount: 7,
  },
};

export const DeepLinkedSidechain: Story = {
  args: {
    activeFileKey: "subagent:agent-4",
    files: [file("main"), ...sidechains(9)],
    subagentCount: 9,
  },
};

export const SingleSidechainWithShortfall: Story = {
  args: {
    files: [file("main"), ...sidechains(1)],
    subagentCount: 5,
  },
};

export const AvailabilityUnknown: Story = {
  args: {
    files: undefined,
    subagentCount: null,
  },
};
