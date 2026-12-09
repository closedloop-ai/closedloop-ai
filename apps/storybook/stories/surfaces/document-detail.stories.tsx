import { AttachmentPurposeSelector } from "@repo/api/src/types/attachment";
import type { DocumentDetail } from "@repo/api/src/types/document";
import {
  DocumentStatus,
  DocumentType,
  SnapshotSource,
} from "@repo/api/src/types/document";
import { TagColor } from "@repo/api/src/types/tag";
import type { BasicUser } from "@repo/api/src/types/user";
import { DocumentEditorScaffold } from "@repo/app/documents/components/document-editor-scaffold";
import { VersionedDocumentEditorContainer } from "@repo/app/documents/components/versioned-document-editor-container";
import { artifactFavoriteKeys } from "@repo/app/documents/hooks/artifact-favorite-keys";
import { attachmentKeys } from "@repo/app/documents/hooks/use-attachments";
import { PRIMARY_NAV_DESTINATIONS } from "@repo/app/shared/lib/primary-nav-destinations";
import type { FixtureRequestContext } from "@repo/app/shared/storybook/fixture-fetch";
import { userKeys } from "@repo/app/users/hooks/use-users";
import type { Meta, StoryObj } from "@storybook/react";
import { documentCustomFieldRoutes } from "../surfaces-v2/fixtures/document-detail-fixtures";
import { AppScreenShell } from "./app-shell";
import { DocumentVersionNavigation } from "./document-version-navigation";

const DOCUMENT_ORG_ID = "org_closedloop";

const CREATED_BY: BasicUser = {
  id: "user-ottilie",
  firstName: "Ottilie",
  lastName: "Eye",
  email: "ottilie@closedloop.ai",
  avatarUrl: null,
};

const DOCUMENT_FIXTURE_DATE = new Date("2026-09-10T16:00:00.000Z");

function buildDocumentDetail({
  id,
  slug,
  title,
  status,
  content,
  latestVersion = 1,
  versionNumber = latestVersion,
  latestContent = content,
}: {
  id: string;
  slug: string;
  title: string;
  status: DocumentStatus;
  content: string;
  latestVersion?: number;
  versionNumber?: number;
  latestContent?: string;
}): DocumentDetail {
  return {
    id,
    organizationId: DOCUMENT_ORG_ID,
    projectId: null,
    type: DocumentType.Doc,
    title,
    slug,
    fileName: null,
    status,
    priority: null,
    latestVersion,
    createdById: CREATED_BY.id,
    createdBy: CREATED_BY,
    assigneeId: CREATED_BY.id,
    assignee: CREATED_BY,
    approverId: null,
    approver: null,
    repositorySnapshot: { repositories: [], source: SnapshotSource.None },
    templateForType: null,
    sortOrder: 1,
    createdAt: DOCUMENT_FIXTURE_DATE,
    updatedAt: DOCUMENT_FIXTURE_DATE,
    project: null,
    tags: [
      { color: TagColor.Blue, id: "tag-playbook", name: "Playbook" },
      { color: TagColor.Violet, id: "tag-handoff", name: "Handoff" },
    ],
    version: {
      content,
      createdAt: DOCUMENT_FIXTURE_DATE,
      createdById: CREATED_BY.id,
      documentId: id,
      id: `${id}-v${versionNumber}`,
      version: versionNumber,
    },
    latestVersionContent: latestContent,
  };
}

const AGENT_HANDOFF_MARKDOWN = `# Agent Session Handoff Checklist

Run through this before you hand an agent-authored branch to a human
reviewer. It is a Doc, not a Plan — nothing here blocks a merge, it is just
the checklist the team agreed on.

## Before requesting review

- Confirm the session's summary actually describes what changed, not just
  what was asked for.
- Re-read the diff once, end to end, even if CI is green.
- Check that any new component has a story covering its loading, error, and
  empty states — not just the happy path.

## Flag anything the agent could not verify itself

Agents are honest about what they could not check. Carry that forward: if a
state was reasoned about rather than rendered, say so in the PR description
instead of letting it read as verified.

## After merge

- Watch the first deploy.
- Close the loop: drop a note back in the originating session so the next
  person picking up related work has the context.
`;

const DOCUMENT_DETAIL = buildDocumentDetail({
  content: AGENT_HANDOFF_MARKDOWN,
  id: "doc-agent-handoff",
  slug: "agent-session-handoff-checklist",
  status: DocumentStatus.InReview,
  title: "Agent Session Handoff Checklist",
});

const DOCUMENT_DETAIL_BLANK = buildDocumentDetail({
  content: "",
  id: "doc-fresh-blank",
  slug: "untitled-document",
  status: DocumentStatus.Draft,
  title: "Untitled Document",
});

const DESIGN_REVIEW_PROCESS_ID = "doc-design-review-process";
const DESIGN_REVIEW_PROCESS_SLUG = "design-review-process";

const DESIGN_REVIEW_V1_MARKDOWN = `# Design Review Process

Run every UI change through this before requesting sign-off.

## Steps

1. Post the Figma link and a one-line summary in #design-review.
2. Tag the reviewer for the surface you touched.
3. Wait for a thumbs-up before merging.
`;

const DESIGN_REVIEW_V2_MARKDOWN = `# Design Review Process

Run every UI change through this before requesting sign-off.

## Steps

1. Post the Figma link and a one-line summary in #design-review.
2. Tag the reviewer for the surface you touched.
3. Run the contrast checker against both themes and note the result.
4. Wait for a thumbs-up before merging.
`;

const DOCUMENT_DETAIL_HISTORY_LATEST = buildDocumentDetail({
  content: DESIGN_REVIEW_V2_MARKDOWN,
  id: DESIGN_REVIEW_PROCESS_ID,
  latestVersion: 2,
  slug: DESIGN_REVIEW_PROCESS_SLUG,
  status: DocumentStatus.Approved,
  title: "Design Review Process",
  versionNumber: 2,
});

const DOCUMENT_DETAIL_HISTORY_V1 = buildDocumentDetail({
  content: DESIGN_REVIEW_V1_MARKDOWN,
  id: DESIGN_REVIEW_PROCESS_ID,
  latestContent: DESIGN_REVIEW_V2_MARKDOWN,
  latestVersion: 2,
  slug: DESIGN_REVIEW_PROCESS_SLUG,
  status: DocumentStatus.Approved,
  title: "Design Review Process",
  versionNumber: 1,
});

type StoryDocumentEditorProps = {
  document: DocumentDetail;
  currentVersion: number;
  onVersionChange: (version: number) => void;
};

function StoryDocumentEditor({
  currentVersion,
  document,
  onVersionChange,
}: StoryDocumentEditorProps) {
  return (
    <DocumentEditorScaffold
      currentVersion={currentVersion}
      deleteDialogTitle="Document"
      document={document}
      emptyContentPlaceholder="Start writing..."
      focusBodyWhenEmpty
      onVersionChange={onVersionChange}
    />
  );
}

const NAV_PATHS = PRIMARY_NAV_DESTINATIONS.map(
  (destination) => destination.path
);

type DocumentDetailScreenProps = {
  activePath?: string;
  document: DocumentDetail;
  version?: number;
};

const DocumentDetailScreen = ({
  activePath = "/documents",
  document,
  version,
}: DocumentDetailScreenProps) => (
  <AppScreenShell activePath={activePath} hideHeader>
    <DocumentVersionNavigation
      path={`/documents/${document.slug}`}
      version={version}
    >
      <VersionedDocumentEditorContainer
        editor={StoryDocumentEditor}
        slug={document.slug}
      />
    </DocumentVersionNavigation>
  </AppScreenShell>
);

function appCoreParamsFor(
  document: DocumentDetail,
  versionsByNumber: Record<number, DocumentDetail> = {
    [document.latestVersion]: document,
  }
) {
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
      ...documentCustomFieldRoutes(document.id),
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
    ],
  };
}

const meta = {
  title: "Surfaces v1.0/Documents/Document Detail",
  component: DocumentDetailScreen,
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
        "The document fixture this story mounts. Not a live control — the object is too structured for the Controls panel; switch between the named stories below instead.",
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
    document: DOCUMENT_DETAIL,
  },
  parameters: {
    layout: "fullscreen",
    docs: { story: { inline: false, iframeHeight: 900 } },
    appCore: appCoreParamsFor(DOCUMENT_DETAIL),
  },
} satisfies Meta<typeof DocumentDetailScreen>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const FreshBlankDocument: Story = {
  name: "Fresh blank document",
  args: { document: DOCUMENT_DETAIL_BLANK },
  parameters: { appCore: appCoreParamsFor(DOCUMENT_DETAIL_BLANK) },
};

export const Loading: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: `/documents/by-slug/${DOCUMENT_DETAIL.slug}`,
          respond: () => new Promise<never>(() => undefined),
        },
      ],
    },
  },
};

export const HistoricalVersion: Story = {
  name: "Historical version (Restore Version)",
  args: { document: DOCUMENT_DETAIL_HISTORY_V1, version: 1 },
  parameters: {
    appCore: appCoreParamsFor(DOCUMENT_DETAIL_HISTORY_V1, {
      1: DOCUMENT_DETAIL_HISTORY_V1,
      2: DOCUMENT_DETAIL_HISTORY_LATEST,
    }),
  },
};
