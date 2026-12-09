import {
  type ArtifactLinkEndpoint,
  type ArtifactLinkWithEndpoints,
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { AttachmentPurposeSelector } from "@repo/api/src/types/attachment";
import { Priority } from "@repo/api/src/types/common";
import {
  type DocumentDetail,
  DocumentStatus,
  DocumentType,
  type DocumentWithProject,
  IssueStatus,
  SnapshotSource,
} from "@repo/api/src/types/document";
import { TagColor } from "@repo/api/src/types/tag";
import {
  ApproverRole,
  type BasicUser,
  type User,
} from "@repo/api/src/types/user";
import { DocumentEditorScaffold } from "@repo/app/documents/components/document-editor-scaffold";
import { VersionedDocumentEditorContainer } from "@repo/app/documents/components/versioned-document-editor-container";
import { artifactFavoriteKeys } from "@repo/app/documents/hooks/artifact-favorite-keys";
import { attachmentKeys } from "@repo/app/documents/hooks/use-attachments";
import { PRIMARY_NAV_DESTINATIONS } from "@repo/app/shared/lib/primary-nav-destinations";
import type { FixtureRequestContext } from "@repo/app/shared/storybook/fixture-fetch";
import { teamKeys } from "@repo/app/teams/hooks/use-teams";
import { userKeys } from "@repo/app/users/hooks/use-users";
import type { Meta, StoryObj } from "@storybook/react";
import { AppScreenShell } from "./app-shell";
import { DocumentVersionNavigation } from "./document-version-navigation";

const DOCUMENT_ORG_ID = "org_closedloop";
const USER_FIXTURE_DATE = new Date("2026-01-01T00:00:00.000Z");

function toBasicUser(user: User): BasicUser {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    avatarUrl: user.avatarUrl,
  };
}

function orgUser({
  id,
  firstName,
  lastName,
  email,
  role,
}: {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: ApproverRole;
}): User {
  return {
    id,
    clerkId: `clerk_${id}`,
    organizationId: DOCUMENT_ORG_ID,
    email,
    firstName,
    lastName,
    avatarUrl: null,
    phoneNumber: null,
    role,
    linearId: null,
    slackId: null,
    githubUsername: null,
    active: true,
    createdAt: USER_FIXTURE_DATE,
    updatedAt: USER_FIXTURE_DATE,
  };
}

const OTTILIE_USER = orgUser({
  id: "user-ottilie",
  firstName: "Ottilie",
  lastName: "Eye",
  email: "ottilie@closedloop.ai",
  role: ApproverRole.Pm,
});
const PASCOE_USER = orgUser({
  id: "user-pascoe",
  firstName: "Pascoe",
  lastName: "Birchall",
  email: "pascoe@closedloop.ai",
  role: ApproverRole.Engineer,
});
const MARISOL_USER = orgUser({
  id: "user-marisol",
  firstName: "Marisol",
  lastName: "Ashgrove",
  email: "marisol@closedloop.ai",
  role: ApproverRole.TechLead,
});

const OTTILIE = toBasicUser(OTTILIE_USER);
const PASCOE = toBasicUser(PASCOE_USER);

const ORG_USERS_FIXTURE: User[] = [OTTILIE_USER, PASCOE_USER, MARISOL_USER];

type BuildPrdDetailArgs = {
  id: string;
  slug: string;
  title: string;
  status: DocumentStatus;
  priority?: Priority | null;
  content: string;
  latestVersion?: number;
  versionNumber?: number;
  latestContent?: string;
  project?: DocumentWithProject["project"];
  assignee?: BasicUser | null;
  tags?: DocumentWithProject["tags"];
};

function buildPrdDetail({
  id,
  slug,
  title,
  status,
  priority = null,
  content,
  latestVersion = 1,
  versionNumber = latestVersion,
  latestContent = content,
  project = null,
  assignee = OTTILIE,
  tags = [],
}: BuildPrdDetailArgs): DocumentDetail {
  return {
    id,
    organizationId: DOCUMENT_ORG_ID,
    projectId: project?.id ?? null,
    type: DocumentType.Prd,
    title,
    slug,
    fileName: null,
    status,
    priority,
    latestVersion,
    createdById: OTTILIE.id,
    createdBy: OTTILIE,
    assigneeId: assignee?.id ?? null,
    assignee,
    approverId: null,
    approver: null,
    repositorySnapshot: { repositories: [], source: SnapshotSource.None },
    templateForType: null,
    sortOrder: 1,
    createdAt: USER_FIXTURE_DATE,
    updatedAt: USER_FIXTURE_DATE,
    project,
    tags,
    version: {
      content,
      createdAt: USER_FIXTURE_DATE,
      createdById: OTTILIE.id,
      documentId: id,
      id: `${id}-v${versionNumber}`,
      version: versionNumber,
    },
    latestVersionContent: latestContent,
  };
}

const TEAM_PLATFORM = { id: "team-platform", name: "Platform" };
const PROJECT_INBOX: DocumentWithProject["project"] = {
  id: "proj-inbox-notifications",
  name: "Inbox & Notifications",
  teams: [TEAM_PLATFORM],
};

const PRD_MARKDOWN_V1 = `# Unified Inbox Unread Signal

## Problem

The inbox currently shows two separate unread signals inherited from
Liveblocks' default styling: a full-row background tint and a separate
unread dot, both driven by the same boolean. Nothing in the codebase
documents this as a deliberate design choice.

## Goals

- One unread signal per row, matching how every other colored-border or
  dot indicator in this codebase already works.
- Keep the remaining signal legible in both light and dark themes.

## Proposal

Drop the full-row tint and keep the dot.
`;

const PRD_MARKDOWN_V2 = `# Unified Inbox Unread Signal

## Problem

The inbox currently shows two separate unread signals inherited from
Liveblocks' default styling: a full-row background tint and a separate
unread dot, both driven by the same boolean. Nothing in the codebase
documents this as a deliberate design choice, and it reads as unfamiliar
next to every other status signal in the product, which use exactly one
indicator per state.

## Goals

- One unread signal per row, matching how every other colored-border or
  dot indicator in this codebase already works.
- Keep the remaining signal legible in both light and dark themes.
- Document the override the same way every other Liveblocks default in
  this codebase is already documented, so the next person who touches
  the inbox does not have to rediscover this.

## Non-goals

- Redesigning inbox grouping, filtering, or bulk read/unread actions.
- Changing what counts as "unread" server-side.

## Proposal

Drop the full-row tint and keep the dot. The dot alone already carries
the same information the tint does, at the same glance cost every other
status dot in the app already asks of a user.

## Rollout

No flag: this is a pure visual fix with no data-model change. Ship it as
a CSS override on the inbox row component, then decompose this PRD into
an Issue for the change and a follow-up Issue for a contrast regression
test on the dot in both themes.
`;

const PRD_DEFAULT = buildPrdDetail({
  content: PRD_MARKDOWN_V2,
  id: "prd-inbox-unread-signal",
  priority: Priority.High,
  project: PROJECT_INBOX,
  slug: "unified-inbox-unread-signal",
  status: DocumentStatus.InReview,
  tags: [
    { color: TagColor.Blue, id: "tag-inbox", name: "Inbox" },
    { color: TagColor.Amber, id: "tag-design-debt", name: "Design Debt" },
  ],
  title: "Unified Inbox Unread Signal",
});

const PRD_HISTORY_LATEST = buildPrdDetail({
  content: PRD_MARKDOWN_V2,
  id: PRD_DEFAULT.id,
  latestVersion: 2,
  priority: PRD_DEFAULT.priority,
  project: PROJECT_INBOX,
  slug: PRD_DEFAULT.slug,
  status: DocumentStatus.InReview,
  tags: PRD_DEFAULT.tags,
  title: PRD_DEFAULT.title,
  versionNumber: 2,
});

const PRD_HISTORY_V1 = buildPrdDetail({
  content: PRD_MARKDOWN_V1,
  id: PRD_DEFAULT.id,
  latestContent: PRD_MARKDOWN_V2,
  latestVersion: 2,
  priority: PRD_DEFAULT.priority,
  project: PROJECT_INBOX,
  slug: PRD_DEFAULT.slug,
  status: DocumentStatus.InReview,
  tags: PRD_DEFAULT.tags,
  title: PRD_DEFAULT.title,
  versionNumber: 1,
});

const PRD_FRESH_MARKDOWN = `# Session Retry Backoff Policy

## Problem

A dropped connection during a session currently retries on a fixed
1-second interval with no backoff, so a genuinely down compute target
gets hammered with retries until a human notices and cancels the run.

## Goals

- Exponential backoff with a sane ceiling, so a real outage degrades to
  occasional retries rather than a retry storm.
- No change to the retry behavior for a merely slow response.

## Proposal

Generated from the incident notes on the retry-storm postmortem. Needs a
pass with the team before this goes further — proposal section is a
first draft, not yet reviewed.
`;

const PRD_FRESH = buildPrdDetail({
  content: PRD_FRESH_MARKDOWN,
  id: "prd-session-retry-backoff",
  priority: Priority.Medium,
  project: null,
  slug: "session-retry-backoff-policy",
  status: DocumentStatus.Draft,
  tags: [],
  title: "Session Retry Backoff Policy",
});

function artifactEndpoint({
  id,
  name,
  slug,
  subtype,
  status,
  priority = null,
  assignee = null,
  sortOrder = 1,
}: {
  id: string;
  name: string;
  slug: string;
  subtype: ArtifactSubtype;
  status: string;
  priority?: Priority | null;
  assignee?: BasicUser | null;
  sortOrder?: number;
}): ArtifactLinkEndpoint {
  return {
    id,
    organizationId: DOCUMENT_ORG_ID,
    projectId: PROJECT_INBOX?.id ?? null,
    type: ArtifactType.Document,
    subtype,
    name,
    slug,
    status,
    priority,
    assigneeId: assignee?.id ?? null,
    assignee,
    dueDate: null,
    externalUrl: null,
    sortOrder,
    createdAt: USER_FIXTURE_DATE,
    createdById: OTTILIE.id,
    updatedAt: USER_FIXTURE_DATE,
  };
}

const PRD_ENDPOINT = artifactEndpoint({
  id: PRD_DEFAULT.id,
  name: PRD_DEFAULT.title,
  priority: PRD_DEFAULT.priority,
  slug: PRD_DEFAULT.slug,
  status: PRD_DEFAULT.status,
  subtype: ArtifactSubtype.Prd,
});

const FEAT_DROP_TINT = artifactEndpoint({
  assignee: OTTILIE,
  id: "feat-drop-row-tint",
  name: "Drop Inbox Row Tint Override",
  priority: Priority.High,
  slug: "drop-inbox-row-tint-override",
  sortOrder: 1,
  status: IssueStatus.InProgress,
  subtype: ArtifactSubtype.Feature,
});

const FEAT_CONTRAST_TEST = artifactEndpoint({
  id: "feat-contrast-test",
  name: "Add Contrast Regression Test for Unread Dot",
  priority: Priority.Medium,
  slug: "contrast-regression-test-unread-dot",
  sortOrder: 2,
  status: IssueStatus.Backlog,
  subtype: ArtifactSubtype.Feature,
});

const PLAN_REMOVE_TINT = artifactEndpoint({
  assignee: PASCOE,
  id: "plan-remove-row-tint",
  name: "Implementation Plan: Remove Inbox Row Tint",
  slug: "implementation-plan-remove-inbox-row-tint",
  sortOrder: 1,
  status: DocumentStatus.Draft,
  subtype: ArtifactSubtype.ImplementationPlan,
});

const ASSOCIATED_LINKS: ArtifactLinkWithEndpoints[] = [
  {
    createdAt: USER_FIXTURE_DATE,
    id: "link-prd-feat-tint",
    linkType: LinkType.Produces,
    metadata: null,
    organizationId: DOCUMENT_ORG_ID,
    source: PRD_ENDPOINT,
    sourceId: PRD_DEFAULT.id,
    target: FEAT_DROP_TINT,
    targetId: FEAT_DROP_TINT.id,
  },
  {
    createdAt: USER_FIXTURE_DATE,
    id: "link-prd-feat-contrast",
    linkType: LinkType.Produces,
    metadata: null,
    organizationId: DOCUMENT_ORG_ID,
    source: PRD_ENDPOINT,
    sourceId: PRD_DEFAULT.id,
    target: FEAT_CONTRAST_TEST,
    targetId: FEAT_CONTRAST_TEST.id,
  },
  {
    createdAt: USER_FIXTURE_DATE,
    id: "link-feat-plan-tint",
    linkType: LinkType.Produces,
    metadata: null,
    organizationId: DOCUMENT_ORG_ID,
    source: FEAT_DROP_TINT,
    sourceId: FEAT_DROP_TINT.id,
    target: PLAN_REMOVE_TINT,
    targetId: PLAN_REMOVE_TINT.id,
  },
];

type StoryPRDEditorProps = {
  document: DocumentDetail;
  currentVersion: number;
  onVersionChange: (version: number) => void;
};

function StoryPRDEditor({
  document,
  currentVersion,
  onVersionChange,
}: Readonly<StoryPRDEditorProps>) {
  const prd = document;

  return (
    <DocumentEditorScaffold
      currentVersion={currentVersion}
      deleteDialogTitle="PRD"
      document={prd}
      onVersionChange={onVersionChange}
    />
  );
}

const NAV_PATHS = PRIMARY_NAV_DESTINATIONS.map(
  (destination) => destination.path
);

type PRDDetailScreenProps = {
  activePath?: string;
  document: DocumentDetail;
  version?: number;
};

const PRDDetailScreen = ({
  activePath = "/documents",
  document,
  version,
}: PRDDetailScreenProps) => (
  <AppScreenShell activePath={activePath} hideHeader>
    <DocumentVersionNavigation
      path={`/documents/${document.slug}`}
      version={version}
    >
      <VersionedDocumentEditorContainer
        editor={StoryPRDEditor}
        slug={document.slug}
      />
    </DocumentVersionNavigation>
  </AppScreenShell>
);

function appCoreParamsFor(
  document: DocumentDetail,
  options: {
    versionsByNumber?: Record<number, DocumentDetail>;
    associatedLinks?: ArtifactLinkWithEndpoints[];
  } = {}
) {
  const {
    versionsByNumber = { [document.latestVersion]: document },
    associatedLinks = ASSOCIATED_LINKS,
  } = options;

  return {
    apiRoutes: [
      {
        method: "GET",
        path: `/documents/by-slug/${document.slug}`,
        respond: ({ searchParams }: FixtureRequestContext) => {
          const requestedVersion =
            Number(searchParams.get("version")) || document.latestVersion;
          return versionsByNumber[requestedVersion] ?? document;
        },
      },
      {
        method: "POST",
        path: `/documents/${document.id}/versions`,
        respond: ({ body }: FixtureRequestContext) => {
          const input = (body ?? {}) as { content?: string };
          const nextVersion = document.latestVersion + 1;
          return {
            ...document,
            latestVersion: nextVersion,
            latestVersionContent:
              input.content ?? document.latestVersionContent,
            version: {
              ...document.version,
              content: input.content ?? document.version.content,
              id: `${document.id}-v${nextVersion}`,
              version: nextVersion,
            },
          };
        },
      },
      {
        method: "GET",
        path: "/artifact-links/resolved",
        respond: () => associatedLinks,
      },
      {
        method: "DELETE",
        path: "/artifact-links/*",
        respond: () => ({ deleted: true }),
      },
      {
        method: "GET",
        path: "/artifacts/favorites",
        respond: () => [],
      },
    ],
    queryData: [
      [userKeys.currentUser(), null],
      [artifactFavoriteKeys.list(), []],
      [
        attachmentKeys.listByPurpose(
          document.id,
          AttachmentPurposeSelector.Context
        ),
        [],
      ],
      [
        attachmentKeys.listByPurpose(
          document.id,
          AttachmentPurposeSelector.Inline
        ),
        [],
      ],
      [userKeys.organizationUsers(), ORG_USERS_FIXTURE],
      ...(document.project?.teams ?? []).map(
        (team) => [teamKeys.members(team.id), []] as const
      ),
    ],
  };
}

const meta = {
  title: "Surfaces v1.0/PRDs/PRD Detail",
  component: PRDDetailScreen,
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
        "The PRD fixture this story mounts. Not a live control — the object is too structured for the Controls panel; switch between the named stories below instead.",
      table: { disable: true },
    },
    version: {
      control: { type: "number", min: 1 },
      description:
        "The version VersionedDocumentEditorContainer opens on. Omit for latest; set below the fixture's latestVersion to open historical (renders the real Restore Version menu item).",
      table: { category: "State" },
    },
  },
  args: {
    activePath: "/documents",
    document: PRD_DEFAULT,
  },
  parameters: {
    layout: "fullscreen",
    docs: { story: { inline: false, iframeHeight: 900 } },
    appCore: appCoreParamsFor(PRD_DEFAULT),
  },
} satisfies Meta<typeof PRDDetailScreen>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const FreshlyGenerated: Story = {
  name: "Freshly generated (not yet reviewed)",
  args: { activePath: "/documents", document: PRD_FRESH },
  parameters: {
    appCore: appCoreParamsFor(PRD_FRESH, {
      associatedLinks: [],
    }),
  },
};

export const Loading: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: `/documents/by-slug/${PRD_DEFAULT.slug}`,
          respond: () => new Promise<never>(() => undefined),
        },
      ],
    },
  },
};

export const HistoricalVersion: Story = {
  name: "Historical version (Restore Version)",
  args: { document: PRD_HISTORY_V1, version: 1 },
  parameters: {
    appCore: appCoreParamsFor(PRD_HISTORY_V1, {
      versionsByNumber: { 1: PRD_HISTORY_V1, 2: PRD_HISTORY_LATEST },
    }),
  },
};
