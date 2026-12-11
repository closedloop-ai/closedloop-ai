import {
  type ArtifactLinkEndpoint,
  type ArtifactLinkWithEndpoints,
  ArtifactSubtype,
  LinkType,
} from "@repo/api/src/types/artifact";
import type { ArtifactActivityFeedItem } from "@repo/api/src/types/artifact-activity-feed";
import {
  AttachmentPurpose,
  AttachmentPurposeSelector,
  type FileAttachment,
} from "@repo/api/src/types/attachment";
import { ThreadStatus } from "@repo/api/src/types/comment";
import type { CommentAnchor } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import {
  type CommentThreadDto,
  commentApiPaths,
} from "@repo/api/src/types/comment-thread-dto";
import { Priority } from "@repo/api/src/types/common";
import type { CustomFieldValueDetail } from "@repo/api/src/types/custom-field";
import {
  type DocumentDetail,
  DocumentStatus,
  DocumentType,
  type DocumentWithProject,
  IssueStatus,
  RepositoryRole,
  SnapshotSource,
} from "@repo/api/src/types/document";
import type { DocumentSessionsResponse } from "@repo/api/src/types/document-sessions";
import { TagColor } from "@repo/api/src/types/tag";
import type { BasicUser } from "@repo/api/src/types/user";
import {
  type ActivityTimelineRow,
  ActivityTimelineRowKind,
} from "@repo/app/documents/components/artifact-activity/activity-timeline";
import {
  capabilitiesFor,
  makeComment,
  makeThread,
} from "@repo/app/shared/components/comments/comments-pane.fixtures";
import type { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import type {
  FixtureRequestContext,
  FixtureRoute,
} from "@repo/app/shared/storybook/fixture-fetch";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import {
  completeSessionsTrace,
  sessionsPanelDetail,
} from "@repo/app/test/fixtures/sessions-timeline/panel-fixtures";
import { documentRoute } from "../document-route-page";
import { liveAppShellRoutes } from "./live-app-fixtures";
import {
  dana,
  noFavoritesRoute,
  orgUsersRoute,
  priya,
} from "./org-people-fixtures";
import {
  PROJECTS_TEAM_ID,
  projectArtifactsFixture,
  projectDetailFixture,
  projectsFixture,
  projectsTeamMembersFixture,
} from "./projects-fixtures";
import { customFieldsFixture } from "./settings-fixtures";

// The live document routes (Document, PRD, Plan and Issue Detail) read the
// artifact by slug (`GET /documents/by-slug/:slug`, `?version=` for an older
// one) and then the panels around the editor. The artifacts are the ones the
// Project Detail and Documents List fixtures list, so links between pages
// name the same work.

const CREATED_AT = new Date("2026-09-02T09:00:00.000Z");

const PROJECT: DocumentWithProject["project"] = {
  id: projectDetailFixture.id,
  name: projectDetailFixture.name,
  teams: [{ id: PROJECTS_TEAM_ID, name: "Platform Engineering" }],
};

type DetailArgs = {
  id: string;
  type: DocumentType;
  slug: string;
  title: string;
  status: string;
  content: string;
  assignee: DocumentWithProject["assignee"];
  updatedAt: string;
  project?: DocumentWithProject["project"];
  latestVersion?: number;
  /** Which version `version.content` is. Defaults to the latest. */
  versionNumber?: number;
  latestContent?: string;
};

export function buildDocumentDetail({
  id,
  type,
  slug,
  title,
  status,
  content,
  assignee,
  updatedAt,
  project = PROJECT,
  latestVersion = 1,
  versionNumber = latestVersion,
  latestContent = content,
}: DetailArgs): DocumentDetail {
  return {
    ...createMockDocument({
      assignee,
      assigneeId: assignee?.id ?? null,
      createdAt: CREATED_AT,
      createdById: dana.id,
      id,
      latestVersion,
      organizationId: "org_test",
      priority: Priority.High,
      project,
      projectId: project?.id ?? null,
      // Project-less documents carry no repository; project work inherits the
      // project's default.
      repositorySnapshot: project
        ? {
            repositories: [
              {
                fullName: "closedloop-ai/closedloop-ai",
                position: 0,
                role: RepositoryRole.Primary,
              },
            ],
            source: SnapshotSource.ProjectDefaults,
          }
        : { repositories: [], source: SnapshotSource.None },
      slug,
      sortOrder: 1,
      status: status as DocumentWithProject["status"],
      tags: [{ color: TagColor.Blue, id: "tag-platform", name: "Platform" }],
      title,
      type,
      updatedAt: new Date(updatedAt),
    }),
    createdBy: dana,
    latestVersionContent: latestContent,
    version: {
      content,
      createdAt: new Date(updatedAt),
      createdById: dana.id,
      documentId: id,
      id: `${id}-v${versionNumber}`,
      version: versionNumber,
    },
  };
}

const PRD_MARKDOWN = `# Session trace timeline

## Problem
Engineers reviewing a branch jump between the branch page, each session's
trace and the PR to understand what an agent did. There is no single view of
the work in the order it happened.

## Goals
- One timeline for a branch: every session's turns, tool calls and commits.
- Comments anchored to a moment in the trace.
- Zoom from a whole branch to a single turn.

## Non-goals
- Replaying a session.
- Editing a trace.

## Requirements
1. The timeline lists sessions in lanes, newest last.
2. A commit links to the turn that produced it.
3. A reviewer can comment on any turn.

## Success metrics
- Median time to review an agent branch drops by 30%.
`;

const PLAN_MARKDOWN = `# Session trace timeline: implementation plan

## Approach
Build the combined trace from the existing per-session traces, keyed by
branch, and render it with the timeline primitives.

## Steps
1. Add a branch trace read that returns sessions as lanes.
2. Render lanes with the timeline component.
3. Anchor comments to turn ids.
4. Add zoom presets.

## Risks
- Large branches: page lanes beyond 20 sessions.
`;

const ISSUE_MARKDOWN = `# Wire session lanes into the branch trace

## Context
The branch trace shows one session at a time. Lanes let a reviewer see
every session on the branch together.

## Acceptance criteria
- [x] Each session on the branch renders as a lane.
- [ ] Lanes are ordered by start time.
- [ ] A lane collapses to its header.
`;

const DOC_MARKDOWN = `# Engineering onboarding guide

## First day
- Get access to GitHub, Linear and ClosedLoop.
- Install the desktop app and connect it to your workspace.

## First week
- Pair on one agent branch end to end.
- Review a PRD and its implementation plan.

## Where things live
| Topic | Where |
| --- | --- |
| Runbooks | Documents |
| Plans | Project pages |
`;

export const prdDetailFixture = buildDocumentDetail({
  content: PRD_MARKDOWN,
  id: "prd-1",
  assignee: dana,
  latestVersion: 3,
  slug: "PRD-812",
  status: DocumentStatus.Approved,
  title: "Session trace timeline",
  type: DocumentType.Prd,
  updatedAt: "2026-10-01T10:00:00.000Z",
});

export const planDetailFixture = buildDocumentDetail({
  assignee: priya,
  content: PLAN_MARKDOWN,
  id: "plan-1",
  latestVersion: 2,
  slug: "PLN-2140",
  status: DocumentStatus.InReview,
  title: "Session trace timeline: implementation plan",
  type: DocumentType.ImplementationPlan,
  updatedAt: "2026-10-03T15:00:00.000Z",
});

export const issueDetailFixture = buildDocumentDetail({
  assignee: dana,
  content: ISSUE_MARKDOWN,
  id: "issue-1",
  slug: "ISS-11402",
  status: IssueStatus.InProgress,
  title: "Wire session lanes into the branch trace",
  type: DocumentType.Feature,
  updatedAt: "2026-10-06T08:00:00.000Z",
});

export const docDetailFixture = buildDocumentDetail({
  assignee: dana,
  content: DOC_MARKDOWN,
  id: "doc-1",
  latestVersion: 2,
  project: null,
  slug: "DOC-101",
  status: DocumentStatus.Approved,
  title: "Engineering onboarding guide",
  type: DocumentType.Doc,
  updatedAt: "2026-10-06T08:40:00.000Z",
});

const LINKED_AT = new Date("2026-09-03T09:00:00.000Z");

export function link(
  source: ArtifactLinkEndpoint,
  target: ArtifactLinkEndpoint
): ArtifactLinkWithEndpoints {
  return {
    createdAt: LINKED_AT,
    id: `link-${source.id}-${target.id}`,
    linkType: LinkType.Produces,
    metadata: null,
    organizationId: "org_test",
    source,
    sourceId: source.id,
    target,
    targetId: target.id,
  };
}

const { branch, issues, plan, prd } = projectArtifactsFixture;

/**
 * The project's lineage: the PRD produced its plan and issues, and the plan
 * produced the branch it is being built on.
 */
export const artifactLinksFixture = [
  ...[plan, ...issues].map((child) => link(prd, child)),
  link(plan, branch),
];

/** The issue's own plan: the issue produced the project's plan. */
export const issuePlanLinkFixture = link(issues[0] ?? prd, plan);

/**
 * ISS-14863: the issues the guide produced, one in each delivery state (done,
 * in progress, in review, to do) and one nobody is assigned to, so its Details
 * tab's Status and Assignee columns read as Marisol asked. The done issue is also
 * Related to the guide, so it stands for two links yet draws one row.
 */
export const docRelatedIssueLinksFixture: ArtifactLinkWithEndpoints[] = (() => {
  const guide: ArtifactLinkEndpoint = {
    ...prd,
    id: docDetailFixture.id,
    name: docDetailFixture.title,
    slug: docDetailFixture.slug,
    subtype: ArtifactSubtype.Doc,
  };
  const template = issues[0] ?? prd;
  const done: ArtifactLinkEndpoint = {
    ...template,
    id: "issue-4",
    name: "Onboarding checklist in the guide",
    slug: "ISS-11399",
    status: IssueStatus.Done,
  };
  const unassigned: ArtifactLinkEndpoint = {
    ...template,
    assignee: null,
    assigneeId: null,
    id: "issue-5",
    name: "Link the runbooks from the guide",
    slug: "ISS-11405",
    status: IssueStatus.Todo,
  };
  const relatedToDone: ArtifactLinkWithEndpoints = {
    ...link(guide, done),
    id: `link-related-${guide.id}-${done.id}`,
    linkType: LinkType.RelatesTo,
  };
  return [
    ...[done, ...issues, unassigned].map((issue) => link(guide, issue)),
    relatedToDone,
  ];
})();

/**
 * The resolved-links read for `artifactId`: `direction=source` asks for the
 * artifacts that produced it, `direction=target` for the ones it produced.
 */
function linksFor(
  links: ArtifactLinkWithEndpoints[],
  artifactId: string,
  direction: string | null
) {
  return links.filter((row) =>
    direction === "source"
      ? row.targetId === artifactId
      : row.sourceId === artifactId
  );
}

function get(path: string, respond: FixtureRoute["respond"]): FixtureRoute {
  return { method: "GET", path, respond };
}

/** A read that never settles. */
export function pendingBySlugRoute(document: DocumentDetail): FixtureRoute {
  return {
    method: "GET",
    path: `/documents/by-slug/${document.slug}`,
    respond: () => new Promise(() => undefined),
  };
}

/** The same document as it read at `version`, before its latest edit. */
export function olderVersionOf(
  document: DocumentDetail,
  version: number,
  content: string
): DocumentDetail {
  return {
    ...document,
    version: {
      ...document.version,
      content,
      createdAt: new Date("2026-09-10T09:00:00.000Z"),
      id: `${document.id}-v${version}`,
      version,
    },
  };
}

/** `GET /documents/by-slug/:slug`, by `?version=` when one is asked for. */
export function documentBySlugRoute(
  document: DocumentDetail,
  versions: Record<number, DocumentDetail> = {}
): FixtureRoute {
  return get(
    `/documents/by-slug/${document.slug}`,
    ({ searchParams }: FixtureRequestContext) =>
      versions[Number(searchParams.get("version"))] ?? document
  );
}

/** Every read a document page makes, answered for `document`. */
export function documentDetailRoutes(
  document: DocumentDetail,
  {
    attachments = [],
    links = [...artifactLinksFixture, issuePlanLinkFixture],
    versions = {},
  }: {
    /** The document's attached files (ISS-14370); none by default. */
    attachments?: FileAttachment[];
    links?: ArtifactLinkWithEndpoints[];
    versions?: Record<number, DocumentDetail>;
  } = {}
): FixtureRoute[] {
  const id = document.id;
  return [
    documentBySlugRoute(document, versions),
    get(`/documents/${id}/attachments`, ({ searchParams }) =>
      searchParams.get("purpose") === AttachmentPurposeSelector.Context
        ? attachments
        : []
    ),
    get(`/documents/${id}/inherited-additional-repos`, () => ({
      additionalRepos: [],
      source: null,
    })),
    get("/artifact-links/resolved", ({ searchParams }) =>
      linksFor(
        links,
        searchParams.get("artifactId") ?? "",
        searchParams.get("direction")
      )
    ),
    get("/documents", () => [
      prdDetailFixture,
      planDetailFixture,
      issueDetailFixture,
    ]),
    get(`/teams/${PROJECTS_TEAM_ID}/members`, () => projectsTeamMembersFixture),
    get("/projects", () => projectsFixture),
    ...documentCustomFieldRoutes(id),
    orgUsersRoute,
    noFavoritesRoute,
    ...liveAppShellRoutes,
  ];
}

/**
 * The org's custom fields and one document's values, which the document
 * Details tab reads from `GET /documents/:id/custom-field-values`
 * (ISS-12859): the Customer and Effort fields, filled.
 */
export function documentCustomFieldRoutes(documentId: string): FixtureRoute[] {
  const value = (
    fieldId: string,
    extra: Partial<CustomFieldValueDetail>
  ): CustomFieldValueDetail[] => {
    const field = customFieldsFixture.find(
      (candidate) => candidate.id === fieldId
    );
    return field
      ? [
          {
            customFieldId: field.id,
            dateValue: null,
            displayValue: null,
            entityId: documentId,
            enumValue: null,
            fieldType: field.fieldType,
            id: `${documentId}-${field.id}`,
            multiEnumValues: [],
            name: field.name,
            numberValue: null,
            peopleValues: [],
            referenceValues: [],
            showInTable: field.showInTable,
            textValue: null,
            ...extra,
          },
        ]
      : [];
  };
  return [
    get("/custom-fields", () => customFieldsFixture),
    get(`/documents/${documentId}/custom-field-values`, () => [
      ...value("cf_customer", { textValue: "Northwind Traders" }),
      ...value("cf_effort", { numberValue: 3 }),
    ]),
  ];
}

/** A file attached to the issue (ISS-14370), as the attachments read lists it. */
export const issueAttachmentFixture: FileAttachment = {
  artifactId: issueDetailFixture.id,
  createdAt: "2026-10-20T15:00:00.000Z",
  createdById: issueDetailFixture.createdById ?? "user-1",
  filename: "handoff-notes.pdf",
  id: "attachment-issue-handoff-notes",
  mimeType: "application/pdf",
  purpose: AttachmentPurpose.Context,
  sizeBytes: 2048,
};

/**
 * `GET /documents/:id/activity`: one page, newest first, of the activity rows
 * among `rows` (given oldest first, as the example timelines are written).
 */
export function documentActivityRoute(
  documentId: string,
  rows: readonly ActivityTimelineRow[]
): FixtureRoute {
  const items: ArtifactActivityFeedItem[] = rows
    .flatMap((row) =>
      row.kind === ActivityTimelineRowKind.Activity ? [row.item.event] : []
    )
    .reverse();
  return get(`/documents/${documentId}/activity`, () => ({
    items,
    nextCursor: null,
  }));
}

/** `GET /artifacts/:id/comments`: `threads`, on the document comment policy. */
export function documentCommentThreadsRoute(
  documentId: string,
  threads: readonly CommentThreadDto[]
): FixtureRoute {
  return get(commentApiPaths.artifactComments(documentId), () => ({
    artifactId: documentId,
    capabilities: capabilitiesFor(CommentPolicyKey.NativeDocument),
    nextCursor: null,
    threads,
  }));
}

/** An open thread on `documentId` by `author`, anchored by `anchor`. */
export function documentThread({
  anchor,
  author,
  body,
  documentId,
  id,
  status = ThreadStatus.Open,
}: {
  anchor: CommentAnchor;
  author: BasicUser;
  body: string;
  documentId: string;
  id: string;
  status?: ThreadStatus;
}): CommentThreadDto {
  return makeThread({
    anchor,
    artifactId: documentId,
    comments: [
      makeComment({
        author: {
          avatarUrl: null,
          id: author.id,
          name: [author.firstName, author.lastName].filter(Boolean).join(" "),
        },
        body,
        threadId: id,
      }),
    ],
    id,
    status,
  });
}

/** A text anchor on `exact`, a passage of version `documentVersion`'s body. */
export function textAnchor(exact: string, documentVersion = 1): CommentAnchor {
  return {
    documentVersion,
    kind: CommentAnchorKind.Text,
    quote: { exact, prefix: "", suffix: "" },
  };
}

/** The anchor of a comment on the document as a whole. */
export const ARTIFACT_ANCHOR: CommentAnchor = {
  kind: CommentAnchorKind.Artifact,
};

/** A document route opened on `tab` (`?tab=`), as a tab link opens it. */
export function documentTabRoute(
  segment: string,
  slug: string,
  tab: ArtifactDetailTab
): ReturnType<typeof documentRoute> {
  const route = documentRoute(segment, slug);
  return { ...route, path: `${route.path}?tab=${tab}` };
}

/**
 * `GET /documents/:id/sessions`: the sessions that wrote to or commented on
 * the document, as the Sessions tab reads them (the Branch Sessions panel's
 * shared fixture).
 */
export function documentSessionsRoute(documentId: string): FixtureRoute {
  const sessions: DocumentSessionsResponse = {
    detail: {
      id: documentId,
      sessions: sessionsPanelDetail.sessions,
      mergedTrace: [],
      estimatedCostUsd: sessionsPanelDetail.estimatedCostUsd,
      attributedCostUsd: sessionsPanelDetail.estimatedCostUsd,
    },
    trace: completeSessionsTrace,
  };
  return get(`/documents/${documentId}/sessions`, () => sessions);
}
