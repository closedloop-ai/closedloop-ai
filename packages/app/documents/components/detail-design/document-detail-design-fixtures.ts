// gardener-support: test and story data, not shipped
import {
  AttachmentPurpose,
  buildInlineAttachmentMarkdownImage,
  buildInlineAttachmentRef,
  type FileAttachment,
} from "@repo/api/src/types/attachment";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus } from "@repo/api/src/types/document";
import { newestFirst } from "@repo/app/documents/components/artifact-activity/activity-catalog.fixtures";
import { DOCUMENT_EXAMPLE_ROWS } from "@repo/app/documents/components/artifact-activity/activity-example-timelines.fixtures";
import {
  type ActivityTimelineRow,
  ActivityTimelineRowKind,
} from "@repo/app/documents/components/artifact-activity/activity-timeline";
import type { DocumentMetadataBarView } from "@repo/app/documents/components/document-metadata-bar";
import type { GenericCommentRecord } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-comments-rail";
import {
  ArtifactKind,
  ArtifactStatus,
  type GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";

export const DOCUMENT_DESIGN_ARTIFACT: GenericArtifact = {
  id: "document-design-doc-0042",
  slug: "DOC-0042",
  title: "Fixture: Artifact detail pages",
  summary: "Fixture: how every artifact detail page is laid out.",
  kind: ArtifactKind.Document,
  status: ArtifactStatus.InReview,
  owner: "Taylor Morgan",
  ownerInitials: "TM",
  collaborators: ["Taylor Morgan", "Sam Lee", "Jordan Kim"],
  repository: null,
  project: "Fixture: Artifact detail pages",
  tags: ["Design system", "Research"],
  commentCount: 2,
  currentVersion: "5",
  updated: "2h ago",
  updatedAgoMinutes: 120,
  createdAgoDays: 6,
  aiSpend: 0,
  timeToReadyMinutes: 0,
  outcomeScore: 0,
  activityCount: 16,
  relationshipCount: 7,
};

export const DOCUMENT_DESIGN_VERSIONS = { current: 5, latest: 5 } as const;

export const DOCUMENT_DESIGN_BLANK_ARTIFACT = {
  ...DOCUMENT_DESIGN_ARTIFACT,
  id: "document-design-blank",
  slug: "DOC-0043",
  title: "Untitled document",
  collaborators: ["Taylor Morgan"],
  currentVersion: "1",
};

export const DOCUMENT_DESIGN_BLANK_VERSIONS = {
  current: 1,
  latest: 1,
} as const;

export const DOCUMENT_DESIGN_BODY: readonly {
  heading: string;
  paragraphs: readonly string[];
}[] = [
  {
    heading: "Fixture: Problem",
    paragraphs: [
      "Fixture: each artifact type draws its detail page its own way, so a reader relearns the page every time they open a different kind of work.",
      "Fixture: comments, sessions and history sit in different places on each page, and some pages have no place for them at all.",
    ],
  },
  {
    heading: "Fixture: Proposal",
    paragraphs: [
      "Fixture: one shell for every artifact, with the same four tabs in the same order: Artifact, Sessions, Details and Activity.",
      "Fixture: the Artifact tab is the artifact itself. Its body grows with its content and the page scrolls, so a long document reads as one column.",
      "Fixture: Details holds every attribute in one place; Activity is the artifact's history, newest first.",
    ],
  },
  {
    heading: "Fixture: Open questions",
    paragraphs: [
      "Fixture: which comments belong beside the Sessions tab, and which only beside the artifact.",
    ],
  },
];

export const DOCUMENT_DESIGN_TEXT_COMMENT: GenericCommentRecord = {
  id: "document-design-comment-text",
  author: "Riley Chen",
  body: "Fixture: does this hold for the Sessions tab too, or only the Artifact tab?",
  context: "“Its body grows with its content and the page scrolls”",
  anchorPreview: "Its body grows with its content and the page scrolls",
  time: "30m ago",
  anchor: {
    documentVersion: 4,
    kind: CommentAnchorKind.Text,
    quote: {
      exact: "Its body grows with its content and the page scrolls",
      prefix: "",
      suffix: "",
    },
  },
  source: { provider: "native" },
  status: "open",
};

export const DOCUMENT_DESIGN_COMMENTS: readonly GenericCommentRecord[] = [
  {
    id: "document-design-comment-1",
    author: "Sam Lee",
    body: "Fixture: the proposal reads well; can the open questions link their issues?",
    context: "Document comment",
    time: "2h ago",
    anchor: { kind: CommentAnchorKind.Artifact },
    source: { provider: "native" },
    status: "open",
  },
  {
    id: "document-design-comment-2",
    author: "Jordan Kim",
    body: "Fixture: agreed on the tab order.",
    context: "Document comment",
    time: "1h ago",
    anchor: { kind: CommentAnchorKind.Artifact },
    source: { provider: "native" },
    status: "open",
  },
];

const DOCUMENT_ROW_COUNT = 16;

function setsApprover(row: ActivityTimelineRow): boolean {
  if (row.kind !== ActivityTimelineRowKind.Activity) {
    return false;
  }
  const after = row.item.event.after;
  return (
    typeof after === "object" &&
    after !== null &&
    "field" in after &&
    after.field === "approverId"
  );
}

export const DOCUMENT_DESIGN_BLANK_ACTIVITY_ROWS: readonly ActivityTimelineRow[] =
  newestFirst(DOCUMENT_EXAMPLE_ROWS.slice(0, 2));

export const DOCUMENT_DESIGN_ACTIVITY_ROWS: readonly ActivityTimelineRow[] =
  newestFirst(
    DOCUMENT_EXAMPLE_ROWS.slice(0, DOCUMENT_ROW_COUNT).filter(
      (row) => !setsApprover(row)
    )
  );

function thumbnail(fill: string): string {
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="${fill}"/></svg>`
  )}`;
}

export const DOCUMENT_DESIGN_ATTACHMENTS: readonly FileAttachment[] = [
  {
    id: "00000000-0000-7000-8000-000000000201",
    artifactId: DOCUMENT_DESIGN_ARTIFACT.id,
    filename: "fixture-research-notes.md",
    mimeType: "text/markdown",
    sizeBytes: 42_000,
    createdAt: "2026-10-22T09:15:00.000Z",
    createdById: "user-taylor",
    purpose: AttachmentPurpose.Context,
  },
  {
    id: "00000000-0000-7000-8000-000000000202",
    artifactId: DOCUMENT_DESIGN_ARTIFACT.id,
    filename: "fixture-layout-sketch.png",
    mimeType: "image/png",
    sizeBytes: 218_000,
    createdAt: "2026-10-22T09:22:00.000Z",
    createdById: "user-sam",
    purpose: AttachmentPurpose.Context,
    previewUrl: thumbnail("#94a3b8"),
  },
  {
    id: "00000000-0000-7000-8000-000000000203",
    artifactId: DOCUMENT_DESIGN_ARTIFACT.id,
    filename: "fixture-usability-findings.pdf",
    mimeType: "application/pdf",
    sizeBytes: 2_650_000,
    createdAt: "2026-10-23T14:05:00.000Z",
    createdById: "user-jordan",
    purpose: AttachmentPurpose.Context,
  },
];

export const DOCUMENT_DESIGN_PASTED_IMAGE: FileAttachment = {
  id: "00000000-0000-7000-8000-000000000204",
  artifactId: DOCUMENT_DESIGN_ARTIFACT.id,
  filename: "fixture-pasted-screenshot.png",
  mimeType: "image/png",
  sizeBytes: 96_000,
  createdAt: "2026-10-26T11:40:00.000Z",
  createdById: "user-taylor",
  purpose: AttachmentPurpose.Inline,
  previewUrl: thumbnail("#64748b"),
};

export const DOCUMENT_DESIGN_PASTED_IMAGE_VERSION = 4;

export const DOCUMENT_DESIGN_LATEST_CONTENT =
  buildInlineAttachmentMarkdownImage(
    buildInlineAttachmentRef(DOCUMENT_DESIGN_PASTED_IMAGE.id),
    undefined,
    DOCUMENT_DESIGN_PASTED_IMAGE.filename
  );

export const DOCUMENT_DESIGN_METADATA: DocumentMetadataBarView = {
  assignee: {
    id: "fixture-taylor",
    name: "Taylor Morgan",
    email: "taylor@closedloop.invalid",
  },
  handleAssigneeChange: () => undefined,
  handlePriorityChange: () => undefined,
  handleStatusChange: () => undefined,
  priority: Priority.High,
  status: DocumentStatus.InReview,
  teamMembers: [
    {
      id: "fixture-taylor",
      name: "Taylor Morgan",
      email: "taylor@closedloop.invalid",
    },
    { id: "fixture-sam", name: "Sam Lee", email: "sam@closedloop.invalid" },
    {
      id: "fixture-jordan",
      name: "Jordan Kim",
      email: "jordan@closedloop.invalid",
    },
  ],
};
