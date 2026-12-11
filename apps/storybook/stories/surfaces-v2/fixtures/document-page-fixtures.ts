import type { ArtifactLinkWithEndpoints } from "@repo/api/src/types/artifact";
import {
  AttachmentPurpose,
  type FileAttachment,
} from "@repo/api/src/types/attachment";
import { ThreadStatus } from "@repo/api/src/types/comment";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import type { DocumentDetail } from "@repo/api/src/types/document";
import {
  DOCUMENT_DESIGN_ACTIVITY_ROWS,
  DOCUMENT_DESIGN_ATTACHMENTS,
} from "@repo/app/documents/components/detail-design/document-detail-design-fixtures";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import {
  ARTIFACT_ANCHOR,
  docDetailFixture,
  documentActivityRoute,
  documentCommentThreadsRoute,
  documentDetailRoutes,
  documentSessionsRoute,
  documentThread,
  olderVersionOf,
  textAnchor,
} from "./document-detail-fixtures";
import { marco, priya } from "./org-people-fixtures";

// The live Document page (`DocumentEditorContainer` on a document) in each
// state the Document detail design (ISS-12586, DI-05, DI-06) draws, built
// from the reads the page makes: the document and its versions, its
// attachments, its activity, its sessions and its comments.

/** The passage of the body the text comment is on. */
export const DOCUMENT_COMMENTED_PASSAGE =
  "Install the desktop app and connect it to your workspace.";

/** A comment on a passage of the body, quoting it in the rail. */
export const documentTextComment: CommentThreadDto = documentThread({
  anchor: textAnchor(
    DOCUMENT_COMMENTED_PASSAGE,
    docDetailFixture.latestVersion
  ),
  author: priya,
  body: "Should this link the desktop download page?",
  documentId: docDetailFixture.id,
  id: "doc-thread-text",
});

/** Both kinds of comment, and one already resolved. */
export const documentComments: readonly CommentThreadDto[] = [
  documentTextComment,
  documentThread({
    anchor: ARTIFACT_ANCHOR,
    author: marco,
    body: "Can we add a section on the on-call rota?",
    documentId: docDetailFixture.id,
    id: "doc-thread-document",
  }),
  documentThread({
    anchor: ARTIFACT_ANCHOR,
    author: priya,
    body: "The table now lists where plans live.",
    documentId: docDetailFixture.id,
    id: "doc-thread-resolved",
    status: ThreadStatus.Resolved,
  }),
];

/** The files attached to the document: a text file, an image and a PDF. */
export const documentAttachments: readonly FileAttachment[] =
  DOCUMENT_DESIGN_ATTACHMENTS.map((attachment) => ({
    ...attachment,
    artifactId: docDetailFixture.id,
  }));

/** The document's first version, before its latest edit. */
export const documentVersionOne = olderVersionOf(
  docDetailFixture,
  1,
  "# Engineering onboarding guide\n\n## First day\n- Get access to GitHub.\n"
);

/** One state of the document: everything its page shows that changes. */
export type DocumentScenario = {
  document: DocumentDetail;
  attachments: readonly FileAttachment[];
  threads: readonly CommentThreadDto[];
  /** Older versions, by number, for `?version=` and the version dropdown. */
  versions: Record<number, DocumentDetail>;
  /** The resolved links; the project's lineage by default. */
  links?: ArtifactLinkWithEndpoints[];
};

/**
 * Every read the Document page makes, answered for `overrides` (each field
 * over the Default scenario), with the org's comments on the unified API so
 * the rail shows them.
 */
export function documentScenarioRoutes(
  overrides: Partial<DocumentScenario> = {}
): FixtureRoute[] {
  const {
    attachments = documentAttachments,
    document = docDetailFixture,
    threads = documentComments,
    links,
    versions = { 1: documentVersionOne },
  } = overrides;
  return [
    documentCommentThreadsRoute(document.id, threads),
    documentActivityRoute(
      document.id,
      [...DOCUMENT_DESIGN_ACTIVITY_ROWS].reverse()
    ),
    documentSessionsRoute(document.id),
    {
      method: "GET",
      path: `/documents/${document.id}/attachments`,
      // The page reads each purpose on its own (`?purpose=`).
      respond: ({ searchParams }) =>
        attachments.filter(
          (attachment) =>
            (attachment.purpose ?? AttachmentPurpose.Context) ===
            searchParams.get("purpose")
        ),
    },
    ...documentDetailRoutes(document, { links, versions }),
  ];
}
