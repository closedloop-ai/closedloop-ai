import { CommentSurface, ThreadStatus } from "@repo/api/src/types/comment";
import type { CommentAnchorText } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import {
  type CommentAttachmentDto,
  CommentReactionEmoji,
} from "@repo/api/src/types/comment-thread-dto";
import {
  type DocumentDetail,
  DocumentType,
} from "@repo/api/src/types/document";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import type { RealtimeClientPort } from "@repo/realtime-client/port";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import {
  fakeCommentsSource,
  pagedList,
} from "../../../../shared/comments/__tests__/comments-test-source";
import {
  capabilitiesFor,
  makeComment,
  makeThread,
  traceAnchor,
} from "../../../../shared/components/comments/comments-pane.fixtures";
import type { CommentsPaneComposerRenderProps } from "../../../../shared/components/comments/comments-pane-composer";
import { COMMENTS_PANE_TITLE } from "../../../../shared/components/comments/comments-pane-model";
import { CommentsPaneToggleLabel } from "../../../../shared/components/comments/comments-pane-toggle";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  type ArtifactDetailTab,
} from "../../../../shared/lib/artifact-detail-tab";
import { RealtimeProvider } from "../../../../shared/realtime/realtime-provider";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { DocumentEditorScaffold } from "../../document-editor-scaffold";

export const MENTIONS = ["user-sam"];
export const DOCUMENT_ID = "document-1";
export const DOCUMENT_PATH = "/org-test/documents/PRD-1";
export const LATEST_VERSION = 2;
export const SPEC: CommentAttachmentDto = {
  downloadPath: "/comments/attachments/att-1",
  id: "att-1",
  mimeType: "application/pdf",
  name: "spec.pdf",
  size: 10,
};
const TEXT_ANCHOR: CommentAnchorText = {
  kind: CommentAnchorKind.Text,
  documentVersion: LATEST_VERSION,
  quote: { exact: "quoted", prefix: "", suffix: "" },
};
export const DOCUMENT_THREAD = makeThread({
  anchor: { kind: CommentAnchorKind.Artifact },
  artifactId: DOCUMENT_ID,
  comments: [
    makeComment({
      attachments: [SPEC],
      body: "On the document",
      id: "comment-doc",
      reactions: [
        {
          emoji: CommentReactionEmoji.ThumbsUp,
          userIds: ["user-1"],
          viewerReacted: true,
        },
      ],
      threadId: "thread-doc",
    }),
  ],
  id: "thread-doc",
  surface: CommentSurface.DocumentDetail,
});
export const TEXT_THREAD = makeThread({
  anchor: TEXT_ANCHOR,
  artifactId: DOCUMENT_ID,
  id: "thread-text",
  surface: CommentSurface.DocumentDetail,
});
export const RESOLVED_THREAD = makeThread({
  anchor: { kind: CommentAnchorKind.Artifact },
  artifactId: DOCUMENT_ID,
  id: "thread-resolved",
  status: ThreadStatus.Resolved,
  surface: CommentSurface.DocumentDetail,
});
export const TIMELINE_SESSION_ID = "session-a";
export const TIMELINE_THREAD = makeThread({
  anchor: traceAnchor("Ran the focused suite", {
    sessionId: TIMELINE_SESSION_ID,
  }),
  artifactId: DOCUMENT_ID,
  id: "thread-timeline",
  surface: CommentSurface.DocumentTimeline,
});

export function mentionComposer(props: CommentsPaneComposerRenderProps) {
  return (
    <div>
      {props.leadingActions}
      {props.afterField}
      <textarea
        aria-label={props.ariaLabel}
        onChange={(event) => props.onValueChange(event.target.value)}
        value={props.value}
      />
      <button
        onClick={() =>
          props.onSubmit({ body: props.value, mentions: MENTIONS })
        }
        type="button"
      >{`Send ${props.ariaLabel}`}</button>
    </div>
  );
}

export type DocumentCommentsSource = ReturnType<typeof documentSource>;

function documentSource() {
  const source = fakeCommentsSource();
  source.list.mockImplementation((artifactId, options = {}) => {
    if (artifactId !== DOCUMENT_ID) {
      return pagedList([], {
        artifactId,
        capabilities: capabilitiesFor(CommentPolicyKey.NativeSession),
      })(artifactId, options);
    }
    if (options.surface === CommentSurface.DocumentTimeline) {
      return pagedList([TIMELINE_THREAD], {
        artifactId,
        capabilities: capabilitiesFor(CommentPolicyKey.NativeDocumentTimeline),
      })(artifactId, options);
    }
    return pagedList(
      options.surface === CommentSurface.DocumentDetail
        ? [DOCUMENT_THREAD, TEXT_THREAD, RESOLVED_THREAD]
        : [],
      {
        artifactId,
        capabilities: capabilitiesFor(CommentPolicyKey.NativeDocument),
      }
    )(artifactId, options);
  });
  const landed = () => Promise.resolve(DOCUMENT_THREAD);
  for (const write of [
    source.reply,
    source.update,
    source.resolve,
    source.reopen,
    source.react,
    source.unreact,
  ] as const) {
    write.mockImplementation(landed);
  }
  source.delete.mockResolvedValue(undefined);
  source.createThread.mockImplementation((artifactId, request) =>
    Promise.resolve(
      makeThread({ anchor: request.anchor, artifactId, id: "thread-new" })
    )
  );
  source.startAttachmentUpload.mockRejectedValue(new Error("not uploaded"));
  source.attachmentDownloadUrl.mockResolvedValue("https://files.invalid/spec");
  return source;
}

export function renderDocumentPage(
  serve: (source: DocumentCommentsSource) => void,
  {
    currentVersion = LATEST_VERSION,
    path = DOCUMENT_PATH,
    realtime = null,
  }: {
    currentVersion?: number;
    path?: string;
    realtime?: RealtimeClientPort | null;
  } = {}
) {
  const source = documentSource();
  serve(source);
  const navigation = createMemoryNavigation({
    initialPath: path,
    orgSlug: "org-test",
  });
  const page = () => (
    <AppCoreStoryProviders navigationAdapter={navigation.adapter}>
      <RealtimeProvider client={realtime}>
        <DocumentEditorScaffold
          currentVersion={currentVersion}
          deleteDialogTitle="PRD"
          document={DOCUMENT}
          onVersionChange={vi.fn()}
        />
      </RealtimeProvider>
    </AppCoreStoryProviders>
  );
  const view = render(page());
  return {
    navigation,
    remount: () => {
      view.unmount();
      render(page());
    },
    source,
  };
}

export function rail(): HTMLElement | null {
  return screen.queryByRole("complementary", { name: COMMENTS_PANE_TITLE });
}

export function toggle(): HTMLElement | null {
  return screen.queryByRole("button", { name: TOGGLE_NAME });
}

export function toggleButton(label: CommentsPaneToggleLabel): HTMLElement {
  return screen.getByRole("button", { name: label });
}

export async function card(threadId: string): Promise<HTMLElement> {
  return await waitFor(() => {
    const element = document.querySelector<HTMLElement>(
      `[data-thread-id="${threadId}"]`
    );
    if (!element) {
      throw new Error(`no card for ${threadId}`);
    }
    return element;
  });
}

export async function selectTab(tab: ArtifactDetailTab) {
  await userEvent.click(
    screen.getByRole("tab", { name: ARTIFACT_DETAIL_TAB_LABELS[tab] })
  );
}

const TOGGLE_NAME = new RegExp(
  `^(${CommentsPaneToggleLabel.Show}|${CommentsPaneToggleLabel.Hide})$`
);

const DOCUMENT: DocumentDetail = (() => {
  const now = new Date("2026-11-04T00:00:00.000Z");
  return {
    id: DOCUMENT_ID,
    organizationId: "org-1",
    projectId: "project-1",
    type: DocumentType.Prd,
    title: "Comments rail doc",
    slug: "PRD-1",
    fileName: null,
    status: "DRAFT",
    priority: "MEDIUM",
    latestVersion: LATEST_VERSION,
    latestVersionContent: "",
    createdById: "user-1",
    createdBy: null,
    assigneeId: null,
    assignee: null,
    approverId: null,
    approver: null,
    repositorySnapshot: {
      createdAt: now.toISOString(),
      repositories: [],
      source: "none",
    },
    templateForType: null,
    sortOrder: null,
    createdAt: now,
    updatedAt: now,
    version: {
      id: "version-2",
      documentId: DOCUMENT_ID,
      version: LATEST_VERSION,
      content: "",
      createdById: "user-1",
      createdAt: now,
    },
  };
})();
