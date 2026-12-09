import { AttachmentPurposeSelector } from "@repo/api/src/types/attachment";
import { Priority } from "@repo/api/src/types/common";
import type { DocumentDetail } from "@repo/api/src/types/document";
import {
  DocumentType,
  IssueStatus,
  SnapshotSource,
} from "@repo/api/src/types/document";
import { TagColor } from "@repo/api/src/types/tag";
import type { BasicUser } from "@repo/api/src/types/user";
import { customFieldKeys } from "@repo/app/custom-fields/hooks/use-custom-fields";
import { VersionedDocumentEditorContainer } from "@repo/app/documents/components/versioned-document-editor-container";
import { artifactFavoriteKeys } from "@repo/app/documents/hooks/artifact-favorite-keys";
import { attachmentKeys } from "@repo/app/documents/hooks/use-attachments";
import { PRIMARY_NAV_DESTINATIONS } from "@repo/app/shared/lib/primary-nav-destinations";
import type { FixtureRequestContext } from "@repo/app/shared/storybook/fixture-fetch";
import { teamKeys } from "@repo/app/teams/hooks/use-teams";
import { userKeys } from "@repo/app/users/hooks/use-users";
import type { Meta, StoryObj } from "@storybook/react";
import { AppScreenShell, ORG_SLUG } from "./app-shell";
import { DocumentVersionNavigation } from "./document-version-navigation";
import { StoryIssueEditor } from "./issue-detail-editor";

const ORG_ID = "org_closedloop";

const OTTILIE: BasicUser = {
  id: "user-ottilie",
  firstName: "Ottilie",
  lastName: "Eye",
  email: "ottilie@closedloop.ai",
  avatarUrl: null,
};

const PROJECT = {
  id: "project-session-reliability",
  name: "Session Reliability",
  teams: [{ id: "team-platform", name: "Platform" }],
};

const ISSUE_FIXTURE_DATE = new Date("2026-09-15T14:00:00.000Z");

function buildIssueDetail({
  id,
  slug,
  title,
  status,
  content,
  assignee = OTTILIE,
}: {
  id: string;
  slug: string;
  title: string;
  status: IssueStatus;
  content: string;
  assignee?: BasicUser | null;
}): DocumentDetail {
  return {
    id,
    organizationId: ORG_ID,
    projectId: PROJECT.id,
    type: DocumentType.Feature,
    title,
    slug,
    fileName: null,
    status,
    priority: Priority.High,
    latestVersion: 1,
    createdById: OTTILIE.id,
    createdBy: OTTILIE,
    assigneeId: assignee?.id ?? null,
    assignee,
    approverId: null,
    approver: null,
    repositorySnapshot: { repositories: [], source: SnapshotSource.None },
    templateForType: null,
    sortOrder: 1,
    createdAt: ISSUE_FIXTURE_DATE,
    updatedAt: ISSUE_FIXTURE_DATE,
    project: PROJECT,
    customFields: [],
    tags: [
      { color: TagColor.Blue, id: "tag-reliability", name: "Reliability" },
    ],
    version: {
      content,
      createdAt: ISSUE_FIXTURE_DATE,
      createdById: OTTILIE.id,
      documentId: id,
      id: `${id}-v1`,
      version: 1,
    },
    latestVersionContent: content,
  };
}

const ISSUE_DEFAULT_MARKDOWN = `# Fix Duplicate Webhook Delivery on Retry

## Problem

When a downstream webhook consumer times out or returns a 5xx, the retry
worker resends the SAME event instead of checking whether the original
delivery already landed. A consumer without an idempotency key processes the
event twice, which is what triggered last week's double-charge report.

## Reproduction

1. Trigger a webhook delivery to an endpoint that responds slowly (>10s).
2. Let the delivery attempt time out.
3. Watch the retry worker fire attempt 2 while attempt 1 is still in flight
   server-side.
4. Consumer logs show the same \`event.id\` processed twice.

## Expected Behavior

The retry worker should check the delivery ledger for an in-flight or
already-acknowledged attempt before firing a retry, and skip the retry when
one is found.

## Notes

Related to the timeout tuning Ottilie shipped last sprint — that reduced how
OFTEN this fires but did not fix the root cause.
`;

const ISSUE_NO_PLAN_MARKDOWN = `# Session Heartbeat Drops After Reconnect

## Problem

After a desktop client reconnects following a network blip, the session
heartbeat sometimes never resumes. The session then shows as "stale" on the
dashboard even though the user is actively working.

## Reproduction

1. Start a session on desktop.
2. Kill network for 15-20 seconds (airplane mode works).
3. Restore network.
4. Watch the session card — heartbeat does not resume for roughly 1 in 5
   reconnects.

## Notes

Flagged by two team members this week. Still gathering repro steps before
scoping a fix — no plan yet.
`;

const ISSUE_DEFAULT = buildIssueDetail({
  content: ISSUE_DEFAULT_MARKDOWN,
  id: "iss-duplicate-webhook-retry",
  slug: "fix-duplicate-webhook-delivery-on-retry",
  status: IssueStatus.InProgress,
  title: "Fix Duplicate Webhook Delivery on Retry",
});

const ISSUE_NO_PLAN = buildIssueDetail({
  content: ISSUE_NO_PLAN_MARKDOWN,
  id: "iss-flaky-session-heartbeat",
  slug: "session-heartbeat-drops-after-reconnect",
  status: IssueStatus.Triage,
  title: "Session Heartbeat Drops After Reconnect",
});

const NAV_PATHS = PRIMARY_NAV_DESTINATIONS.map(
  (destination) => destination.path
);

type IssueDetailScreenProps = {
  activePath?: string;
  document: DocumentDetail;
  version?: number;
};

const IssueDetailScreen = ({
  activePath = "/issues",
  document,
  version,
}: IssueDetailScreenProps) => (
  <AppScreenShell activePath={activePath} hideHeader>
    <DocumentVersionNavigation
      path={`/documents/${document.slug}`}
      version={version}
    >
      <VersionedDocumentEditorContainer
        editor={StoryIssueEditor}
        slug={document.slug}
      />
    </DocumentVersionNavigation>
  </AppScreenShell>
);

function appCoreParamsFor(issue: DocumentDetail) {
  return {
    apiRoutes: [
      {
        method: "GET",
        path: `/documents/by-slug/${issue.slug}`,
        respond: () => issue,
      },
      {
        method: "POST",
        path: `/documents/${issue.id}/versions`,
        respond: ({ body }: FixtureRequestContext) => {
          const input = (body ?? {}) as { content?: string };
          const nextVersion = issue.latestVersion + 1;
          return {
            ...issue,
            latestVersion: nextVersion,
            latestVersionContent: input.content ?? issue.latestVersionContent,
            version: {
              ...issue.version,
              content: input.content ?? issue.version.content,
              id: `${issue.id}-v${nextVersion}`,
              version: nextVersion,
            },
          };
        },
      },
    ],
    queryData: [
      [userKeys.currentUser(), null],
      [artifactFavoriteKeys.list(), []],
      [
        attachmentKeys.listByPurpose(
          issue.id,
          AttachmentPurposeSelector.Context
        ),
        [],
      ],
      [
        attachmentKeys.listByPurpose(
          issue.id,
          AttachmentPurposeSelector.Inline
        ),
        [],
      ],
      [customFieldKeys.list({}), []],
      ...PROJECT.teams.map((team) => [teamKeys.members(team.id), []] as const),
    ],
  };
}

const meta = {
  title: "Surfaces v1.0/Issues/Issue Detail",
  component: IssueDetailScreen,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    activePath: {
      options: NAV_PATHS,
      control: { type: "select" },
      description: "Which sidebar destination renders as current.",
      table: { category: "Shell" },
    },
    document: {
      description:
        "The issue fixture this story mounts. Not a live control — the object is too structured for the Controls panel; switch between the named stories below instead.",
      table: { disable: true },
    },
    version: {
      control: { type: "number", min: 1 },
      description:
        "The version VersionedDocumentEditorContainer opens on. Omit for latest.",
      table: { category: "State" },
    },
  },
  args: {
    activePath: "/issues",
    document: ISSUE_DEFAULT,
  },
  parameters: {
    layout: "fullscreen",
    docs: { story: { inline: false, iframeHeight: 1000 } },
    appCore: appCoreParamsFor(ISSUE_DEFAULT),
  },
} satisfies Meta<typeof IssueDetailScreen>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Loading: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: `/documents/by-slug/${ISSUE_DEFAULT.slug}`,
          respond: () => new Promise<never>(() => undefined),
        },
      ],
    },
  },
};

export const NoPlanYet: Story = {
  name: "No plan yet",
  args: { document: ISSUE_NO_PLAN },
  parameters: {
    appCore: appCoreParamsFor(ISSUE_NO_PLAN),
  },
};
