import {
  SourceAccessState,
  type SourceOccurrence,
  SourceOccurrenceType,
} from "@repo/api/src/types/agent-component";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  type AgentComponentInvocationReadPage,
  type AgentComponentInvocationReadRow,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { AGENTS_PAGE_SIZE } from "../../lib/agents-timeframe";
import { InvocationEvidenceList } from "./invocation-evidence-list";

const INVOKED_AT = "2026-06-10T10:00:00.000Z";

function makeOccurrence(
  overrides: Partial<SourceOccurrence> &
    Pick<SourceOccurrence, "occurrenceType">
): SourceOccurrence {
  return {
    accessState: SourceAccessState.Accessible,
    repoFullName: null,
    repoPath: null,
    repoCommit: null,
    computeTargetId: null,
    localPath: null,
    packId: null,
    firstSeenAt: INVOKED_AT,
    lastSeenAt: INVOKED_AT,
    ...overrides,
  };
}

function makeRow(
  overrides: Partial<AgentComponentInvocationReadRow> &
    Pick<AgentComponentInvocationReadRow, "id">
): AgentComponentInvocationReadRow {
  return {
    externalInvocationId: `ext-${overrides.id}`,
    sessionId: `session-${overrides.id}`,
    externalSessionId: `ext-session-${overrides.id}`,
    sourceSessionId: `source-session-${overrides.id}`,
    kind: AgentComponentInvocationKind.Skill,
    componentKey: "security/1password",
    relationship: AgentComponentInvocationRelationship.Direct,
    invokedAt: INVOKED_AT,
    sequence: 1,
    anchor: {
      kind: AgentComponentInvocationAnchorKind.Event,
      eventId: `event-${overrides.id}`,
    },
    status: AgentComponentInvocationAttributionStatus.Matched,
    evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
    ...overrides,
  };
}

const localRow = makeRow({
  id: "local-1",
  sourceOccurrence: makeOccurrence({
    occurrenceType: SourceOccurrenceType.Local,
    computeTargetId: "macbook-pro-16-teammate",
    localPath:
      "/Users/someone/Code/hermes-agent/.claude/skills/security/1password/SKILL.md",
  }),
});

const staticFileRow = makeRow({
  id: "static-1",
  sourceOccurrence: makeOccurrence({
    occurrenceType: SourceOccurrenceType.StaticFile,
    localPath: "/var/folders/T/tmp-9f21/scratch-definition.md",
  }),
});

const repositoryRow = makeRow({
  id: "repo-1",
  sourceOccurrence: makeOccurrence({
    occurrenceType: SourceOccurrenceType.Repository,
    repoFullName: "acme/hermes-agent",
    repoCommit: "9f21c4a",
    repoPath: ".claude/skills/security/1password/SKILL.md",
  }),
});

const mixedPathRows = [localRow, staticFileRow, repositoryRow];

const manyRows = Array.from(
  { length: AGENTS_PAGE_SIZE + 24 },
  (_unused, index) =>
    makeRow({
      id: `bulk-${index}`,
      sequence: index + 1,
      sourceOccurrence:
        index % 2 === 0
          ? localRow.sourceOccurrence
          : staticFileRow.sourceOccurrence,
    })
);

function makePage(
  overrides: Partial<AgentComponentInvocationReadPage>
): AgentComponentInvocationReadPage {
  return {
    items: [],
    total: 0,
    hasMore: false,
    unmatchedCount: 0,
    ambiguousCount: 0,
    ...overrides,
  };
}

function PanelFrame({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="max-w-5xl p-6">{children}</div>;
}

const storyDecorator: Decorator = (Story) => (
  <PanelFrame>
    <Story />
  </PanelFrame>
);

const meta = {
  title: "Composites v1.0/Agents/Workspace/Invocation Evidence List",
  tags: ["deprecated"],
  component: InvocationEvidenceList,
  parameters: { layout: "fullscreen" },
  args: {
    page: makePage({ items: mixedPathRows, total: mixedPathRows.length }),
    getSessionHref: (sessionId: string) => `/sessions/${sessionId}`,
  },
  decorators: [storyDecorator],
} satisfies Meta<typeof InvocationEvidenceList>;

export default meta;

type Story = StoryObj<typeof meta>;

export const RedactedAndFallbackPaths: Story = {};

export const Empty: Story = {
  args: { page: makePage({}) },
};

export const TruncatedWithAttributionExceptions: Story = {
  args: {
    page: makePage({
      items: manyRows,
      total: manyRows.length + 40,
      hasMore: true,
      unmatchedCount: 7,
      ambiguousCount: 3,
    }),
  },
};

export const RacyCountBehindDeliveredRows: Story = {
  args: {
    page: makePage({
      items: manyRows,
      total: 12,
      hasMore: false,
      unmatchedCount: 2,
      ambiguousCount: 1,
    }),
  },
};
