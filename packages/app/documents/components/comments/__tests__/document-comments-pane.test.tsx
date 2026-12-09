import { CommentSurface } from "@repo/api/src/types/comment";
import {
  ARTIFACT_COMMENT_PARAM,
  DEFAULT_TAB_PARAM,
} from "@repo/app/shared/lib/detail-route-params";
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COPY_COMMENT_LINK_LABEL } from "../../../../shared/components/comments/comment-control-labels";
import { makeComment } from "../../../../shared/components/comments/comments-pane.fixtures";
import type { CommentsPaneComposerRenderProps } from "../../../../shared/components/comments/comments-pane-composer";
import { COMMENTS_PANE_TITLE } from "../../../../shared/components/comments/comments-pane-model";
import { NEW_THREAD_COMPOSER_LABEL } from "../../../../shared/components/comments/comments-pane-new-thread-composer";
import { CommentsPaneToggleLabel } from "../../../../shared/components/comments/comments-pane-toggle";
import { CommentsPaneOpenKey } from "../../../../shared/components/comments/use-comments-pane-state";
import { ArtifactDetailTab } from "../../../../shared/lib/artifact-detail-tab";
import { ARTIFACT_COMMENT_REPLY_PARAM } from "../../../../shared/lib/detail-route-params";
import type { DocumentSessionsTimelineComments } from "../use-document-sessions-comments";
import {
  card,
  DOCUMENT_ID,
  DOCUMENT_PATH,
  DOCUMENT_THREAD,
  LATEST_VERSION,
  mentionComposer,
  rail,
  renderDocumentPage,
  selectTab,
  TIMELINE_SESSION_ID,
  TIMELINE_THREAD,
  toggle,
  toggleButton,
} from "./document-comments-pane-harness";

const mocks = vi.hoisted(() => ({
  source: null as unknown,
}));

vi.mock(
  "@repo/app/shared/comments/use-artifact-comments",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/shared/comments/use-artifact-comments")
    >()),
    useHttpCommentsDataSource: () => mocks.source,
  })
);
vi.mock("@repo/app/users/components/org-mention-composer", () => ({
  renderOrgMentionPaneComposer: (props: CommentsPaneComposerRenderProps) =>
    mentionComposer(props),
}));
vi.mock("@repo/app/users/hooks/use-users", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/app/users/hooks/use-users")>()),
  useCurrentUser: () => ({
    data: { id: "user-1", organizationId: "org-1" },
    isLoading: false,
  }),
  useOrganizationUsers: () => ({ data: [] }),
}));
vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ isPending: true }),
}));
vi.mock("@repo/collaboration/client/doc-sync-room", () => ({
  DocSyncRoom: ({ children }: { children: ReactNode }) => children,
  useDocSyncRoom: () => ({ room: null, failed: false }),
}));
vi.mock("@repo/collaboration/client/presence", () => ({
  InlinePresence: () => null,
}));
vi.mock("@repo/rich-text/rich-text-toolbar", () => ({
  RichTextToolbar: () => null,
}));
vi.mock("../../collaborative-editor-body", () => ({
  CollaborativeEditorBody: () => null,
}));
vi.mock("../../editor/editable-document-title", () => ({
  EditableDocumentTitle: () => null,
}));
vi.mock("../../../hooks/use-document-version-signals", () => ({
  useDocumentVersionSignals: () => undefined,
}));
vi.mock("../../document-sessions-tab", () => ({
  DocumentSessionsTab: (props: {
    timelineComments?: DocumentSessionsTimelineComments;
  }) => <SessionsTimelineStandIn timelineComments={props.timelineComments} />,
}));
vi.mock("../../document-shell-activity", () => ({
  DocumentShellActivity: () => null,
}));

const RETIRED_VERSION_UI = [/Viewing v\d/, /from v\d/, /Version of origin/];

function renderDocument(options?: Parameters<typeof renderDocumentPage>[1]) {
  return renderDocumentPage((source) => {
    mocks.source = source;
  }, options);
}

afterEach(() => {
  globalThis.localStorage.clear();
});

describe("a document comments rail (PLN-2250 T-5.1)", () => {
  it("shows the shared pane and its toggle on Artifact, and neither on Details or Activity (AC-001)", async () => {
    renderDocument();

    expect(
      await screen.findByRole("complementary", { name: COMMENTS_PANE_TITLE })
    ).toBeInTheDocument();
    expect(toggle()).toHaveAttribute("aria-expanded", "true");

    for (const tab of [ArtifactDetailTab.Details, ArtifactDetailTab.Activity]) {
      await selectTab(tab);
      expect(rail()).toBeNull();
      expect(toggle()).toBeNull();
    }
  });

  it("shows the shared pane and its toggle on the Sessions tab too (AC-001)", async () => {
    renderDocument();

    await selectTab(ArtifactDetailTab.Sessions);

    expect(rail()).not.toBeNull();
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
  });

  it("remembers the Artifact rail's open state apart from the Sessions rail, across a remount (AC-002)", async () => {
    const { remount } = renderDocument();
    await userEvent.click(
      await screen.findByRole("button", { name: CommentsPaneToggleLabel.Hide })
    );

    expect(rail()).toBeNull();
    expect(
      globalThis.localStorage.getItem(CommentsPaneOpenKey.DocumentArtifact)
    ).toBe("false");
    await selectTab(ArtifactDetailTab.Sessions);
    expect(rail()).not.toBeNull();

    await selectTab(ArtifactDetailTab.Artifact);
    remount();
    expect(rail()).toBeNull();
    expect(toggleButton(CommentsPaneToggleLabel.Show)).toHaveAttribute(
      "aria-expanded",
      "false"
    );
  });

  it("keeps a reply draft across closing the rail and a visit to Details (AC-003)", async () => {
    renderDocument();
    await userEvent.click(
      within(await card(DOCUMENT_THREAD.id)).getByRole("button", {
        name: "Reply to comment",
      })
    );
    await userEvent.type(
      screen.getByRole("textbox", { name: "Reply to comment" }),
      "Kept"
    );

    await userEvent.click(toggleButton(CommentsPaneToggleLabel.Hide));
    await userEvent.click(toggleButton(CommentsPaneToggleLabel.Show));
    expect(
      screen.getByRole("textbox", { name: "Reply to comment" })
    ).toHaveValue("Kept");

    await selectTab(ArtifactDetailTab.Details);
    await selectTab(ArtifactDetailTab.Artifact);
    expect(
      await screen.findByRole("textbox", { name: "Reply to comment" })
    ).toHaveValue("Kept");
  });

  it("keeps a Sessions-rail reply draft across closing the rail and a visit to Details (AC-003)", async () => {
    renderDocument();
    await selectTab(ArtifactDetailTab.Sessions);
    await userEvent.click(
      within(await card(TIMELINE_THREAD.id)).getByRole("button", {
        name: "Reply to comment",
      })
    );
    await userEvent.type(
      screen.getByRole("textbox", { name: "Reply to comment" }),
      "Kept"
    );

    await userEvent.click(toggleButton(CommentsPaneToggleLabel.Hide));
    await userEvent.click(toggleButton(CommentsPaneToggleLabel.Show));
    await selectTab(ArtifactDetailTab.Details);
    await selectTab(ArtifactDetailTab.Sessions);

    expect(
      await screen.findByRole("textbox", { name: "Reply to comment" })
    ).toHaveValue("Kept");
  });

  it("reads the document's own threads, not its timeline's (AC-006)", async () => {
    const { source } = renderDocument();

    await card(DOCUMENT_THREAD.id);
    expect(source.list).toHaveBeenCalledWith(
      DOCUMENT_ID,
      expect.objectContaining({ surface: CommentSurface.DocumentDetail })
    );
  });

  it("reads the timeline only once the Sessions tab is visited with its rail open", async () => {
    globalThis.localStorage.setItem(
      CommentsPaneOpenKey.DocumentSessions,
      "false"
    );
    const { source } = renderDocument();
    const timelineRead = [
      DOCUMENT_ID,
      expect.objectContaining({ surface: CommentSurface.DocumentTimeline }),
    ] as const;
    await card(DOCUMENT_THREAD.id);
    await selectTab(ArtifactDetailTab.Sessions);
    expect(rail()).toBeNull();
    expect(source.list).not.toHaveBeenCalledWith(...timelineRead);

    await userEvent.click(toggleButton(CommentsPaneToggleLabel.Show));

    expect(await card(TIMELINE_THREAD.id)).toBeInTheDocument();
    expect(source.list).toHaveBeenCalledWith(...timelineRead);
  });

  it("reads no timeline on the Artifact tab before the Sessions tab is visited", async () => {
    const { source } = renderDocument();

    await card(DOCUMENT_THREAD.id);
    expect(source.list).not.toHaveBeenCalledWith(
      DOCUMENT_ID,
      expect.objectContaining({ surface: CommentSurface.DocumentTimeline })
    );
  });

  it("shows no version UI and no composer on an older version (AC-004, D-7)", async () => {
    renderDocument({ currentVersion: LATEST_VERSION - 1 });

    await card(DOCUMENT_THREAD.id);
    const region = rail();
    if (!region) {
      throw new Error("no rail");
    }
    for (const retired of RETIRED_VERSION_UI) {
      expect(within(region).queryByText(retired)).toBeNull();
    }
    expect(
      within(region).queryByRole("textbox", {
        name: NEW_THREAD_COMPOSER_LABEL,
      })
    ).toBeNull();
  });
});

describe("a document comment link (PLN-2250 AC-008)", () => {
  it("opens a closed Artifact rail on the linked thread, and again after the Activity tab", async () => {
    globalThis.localStorage.setItem(
      CommentsPaneOpenKey.DocumentArtifact,
      "false"
    );
    const link = `${DOCUMENT_PATH}?${DEFAULT_TAB_PARAM}=${ArtifactDetailTab.Artifact}&${ARTIFACT_COMMENT_PARAM}=${DOCUMENT_THREAD.id}`;
    const { navigation } = renderDocument({ path: link });

    const linked = await card(DOCUMENT_THREAD.id);
    expect(linked.querySelector('[aria-current="true"]')).not.toBeNull();

    await userEvent.click(toggleButton(CommentsPaneToggleLabel.Hide));
    expect(rail()).toBeNull();
    act(() =>
      navigation.navigate(
        `${DOCUMENT_PATH}?${DEFAULT_TAB_PARAM}=${ArtifactDetailTab.Activity}&${ARTIFACT_COMMENT_PARAM}=${DOCUMENT_THREAD.id}`
      )
    );
    act(() => navigation.navigate(link));

    expect(await card(DOCUMENT_THREAD.id)).toBeInTheDocument();
  });
});

describe("a copied document comment link (ISS-15115)", () => {
  it.each([
    [ArtifactDetailTab.Artifact, DOCUMENT_THREAD.id],
    [ArtifactDetailTab.Sessions, TIMELINE_THREAD.id],
  ])(
    "copies the %s pane thread's link, and a fresh load of it selects that thread",
    async (tab, threadId) => {
      const user = userEvent.setup();
      renderDocument({ path: `${DOCUMENT_PATH}?${DEFAULT_TAB_PARAM}=${tab}` });

      await user.click(
        within(await card(threadId)).getByRole("button", {
          name: COPY_COMMENT_LINK_LABEL,
        })
      );
      const copied = new URL(await navigator.clipboard.readText());

      expect(copied.pathname).toBe(DOCUMENT_PATH);
      expect(copied.searchParams.get(DEFAULT_TAB_PARAM)).toBe(tab);
      expect(copied.searchParams.get(ARTIFACT_COMMENT_PARAM)).toBe(threadId);

      globalThis.localStorage.setItem(
        tab === ArtifactDetailTab.Artifact
          ? CommentsPaneOpenKey.DocumentArtifact
          : CommentsPaneOpenKey.DocumentSessions,
        "false"
      );
      cleanup();
      renderDocument({ path: `${copied.pathname}${copied.search}` });
      const linked = await card(threadId);
      expect(linked.querySelector('[aria-current="true"]')).not.toBeNull();
    }
  );
});

describe("a copied document reply link (ISS-15115)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies a reply's link, and a fresh load of it brings that reply into view", async () => {
    const user = userEvent.setup();
    renderDocumentWithReply(
      `${DOCUMENT_PATH}?${DEFAULT_TAB_PARAM}=${ArtifactDetailTab.Artifact}`
    );

    await user.click(
      within(await replyRow()).getByRole("button", {
        name: COPY_COMMENT_LINK_LABEL,
      })
    );
    const copied = new URL(await navigator.clipboard.readText());

    expect(copied.searchParams.get(ARTIFACT_COMMENT_PARAM)).toBe(
      DOCUMENT_THREAD.id
    );
    expect(copied.searchParams.get(ARTIFACT_COMMENT_REPLY_PARAM)).toBe(
      DOCUMENT_REPLY.id
    );

    globalThis.localStorage.setItem(
      CommentsPaneOpenKey.DocumentArtifact,
      "false"
    );
    cleanup();
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    renderDocumentWithReply(`${copied.pathname}${copied.search}`);

    const reply = await replyRow();
    await vi.waitFor(() => {
      expect(reply).toHaveAttribute("aria-current", "true");
      expect(scrollIntoView.mock.contexts).toContain(reply);
    });
  });

  it("still opens an older thread-only link on its thread, with no reply current", async () => {
    globalThis.localStorage.setItem(
      CommentsPaneOpenKey.DocumentArtifact,
      "false"
    );
    renderDocumentWithReply(
      `${DOCUMENT_PATH}?${DEFAULT_TAB_PARAM}=${ArtifactDetailTab.Artifact}&${ARTIFACT_COMMENT_PARAM}=${DOCUMENT_THREAD.id}`
    );

    const linked = await card(DOCUMENT_THREAD.id);
    await vi.waitFor(() =>
      expect(linked.querySelector('[aria-current="true"]')).not.toBeNull()
    );
    expect(await replyRow()).not.toHaveAttribute("aria-current");
  });
});

describe("a document timeline comment link (PLN-2250 AC-008)", () => {
  it("opens a closed Sessions rail on the linked thread", async () => {
    globalThis.localStorage.setItem(
      CommentsPaneOpenKey.DocumentSessions,
      "false"
    );
    renderDocument({
      path: `${DOCUMENT_PATH}?${DEFAULT_TAB_PARAM}=${ArtifactDetailTab.Sessions}&${ARTIFACT_COMMENT_PARAM}=${TIMELINE_THREAD.id}`,
    });

    const linked = await card(TIMELINE_THREAD.id);

    expect(rail()).not.toBeNull();
    expect(linked.querySelector('[aria-current="true"]')).not.toBeNull();
  });
});

function SessionsTimelineStandIn({
  timelineComments,
}: {
  timelineComments?: DocumentSessionsTimelineComments;
}) {
  const onRenderedSessionsChange = timelineComments?.onRenderedSessionsChange;
  useEffect(() => {
    onRenderedSessionsChange?.({
      coverageNote: null,
      sessionIds: [TIMELINE_SESSION_ID],
    });
  }, [onRenderedSessionsChange]);
  return null;
}

const DOCUMENT_REPLY = makeComment({
  body: "A reply on the document",
  id: "comment-doc-reply",
  threadId: DOCUMENT_THREAD.id,
});

function renderDocumentWithReply(path: string) {
  return renderDocumentPage(
    (source) => {
      mocks.source = source;
      const list = source.list.getMockImplementation();
      source.list.mockImplementation(async (artifactId, options) => {
        const page = await list?.(artifactId, options);
        if (!page) {
          throw new Error("documentSource lost its list fixture");
        }
        return {
          ...page,
          threads: page.threads.map((thread) =>
            thread.id === DOCUMENT_THREAD.id
              ? { ...thread, comments: [...thread.comments, DOCUMENT_REPLY] }
              : thread
          ),
        };
      });
    },
    { path }
  );
}

async function replyRow(): Promise<HTMLElement> {
  const thread = await card(DOCUMENT_THREAD.id);
  return await vi.waitFor(() => {
    const row = thread.querySelector<HTMLElement>(
      `[data-comment-id="${DOCUMENT_REPLY.id}"]`
    );
    if (!row) {
      throw new Error("no reply row");
    }
    return row;
  });
}
