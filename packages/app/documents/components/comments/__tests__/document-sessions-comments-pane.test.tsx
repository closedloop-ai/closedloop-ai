import {
  CommentSurface,
  CommentTargetType,
  type TraceTextAnchor,
} from "@repo/api/src/types/comment";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import type {
  ArtifactCommentsResponse,
  CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeCommentsSource,
  imageAttachment,
  resolveImagesFor,
  withImage,
} from "../../../../shared/comments/__tests__/comments-test-source";
import {
  capabilitiesFor,
  makeThread,
  traceAnchor,
} from "../../../../shared/components/comments/comments-pane.fixtures";
import { CommentsPaneLoadStatus } from "../../../../shared/components/comments/comments-pane-model";
import type { TraceCommentDraftTarget } from "../../../../shared/components/comments/sessions/comments-scope-model";
import { useCommentsPaneDrafts } from "../../../../shared/components/comments/use-comments-pane-drafts";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import {
  DocumentSessionsCommentsPane,
  type DocumentSessionsCommentsPaneProps,
} from "../document-sessions-comments-pane";
import { useDocumentSessionsCommentsRead } from "../use-document-sessions-comments-read";

const mocks = vi.hoisted(() => ({ source: null as unknown }));

vi.mock(
  "@repo/app/shared/comments/use-artifact-comments",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/shared/comments/use-artifact-comments")
    >()),
    useHttpCommentsDataSource: () => mocks.source,
  })
);
vi.mock("@repo/app/users/hooks/use-users", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/app/users/hooks/use-users")>()),
  useCurrentUser: () => ({
    data: { id: "user-1", organizationId: "org-1" },
    isLoading: false,
  }),
  useOrganizationUsers: () => ({ data: [] }),
}));

const DOCUMENT = "document-1";
const SESSION = "session-a";
const SESSION_ARTIFACT = "session-a-artifact";

const DOCUMENT_THREAD = makeThread({
  artifactId: DOCUMENT,
  id: "document-thread",
  surface: CommentSurface.DocumentDetail,
});
const TIMELINE_THREAD = makeThread({
  anchor: traceAnchor("Timeline passage", { row: 2, sessionId: SESSION }),
  artifactId: DOCUMENT,
  id: "timeline-thread",
  surface: CommentSurface.DocumentTimeline,
});
const SESSION_THREAD = makeThread({
  anchor: traceAnchor("Ran the focused suite", { row: 7, sessionId: SESSION }),
  artifactId: SESSION_ARTIFACT,
  id: "session-thread",
});

const SELECTION: TraceTextAnchor = {
  endOffset: 3,
  row: 7,
  selectedText: "Ran",
  sessionId: SESSION,
  sourceText: "Ran",
  startOffset: 0,
  traceId: "trace-1",
  turnId: "turn-7",
};

function page(
  artifactId: string,
  threads: CommentThreadDto[]
): Promise<ArtifactCommentsResponse> {
  return Promise.resolve({
    artifactId,
    capabilities: capabilitiesFor(
      artifactId === DOCUMENT
        ? CommentPolicyKey.NativeDocumentTimeline
        : CommentPolicyKey.NativeSession
    ),
    nextCursor: null,
    threads,
  });
}

function documentSource() {
  const source = fakeCommentsSource();
  source.list.mockImplementation((targetId, options = {}) => {
    if (targetId !== DOCUMENT) {
      return page(SESSION_ARTIFACT, [SESSION_THREAD]);
    }
    if (options.surface === CommentSurface.DocumentTimeline) {
      return page(DOCUMENT, [TIMELINE_THREAD]);
    }
    return page(
      DOCUMENT,
      options.surface ? [DOCUMENT_THREAD] : [DOCUMENT_THREAD, TIMELINE_THREAD]
    );
  });
  source.createThread.mockImplementation((artifactId, request) =>
    Promise.resolve(
      makeThread({ anchor: request.anchor, artifactId, id: "created" })
    )
  );
  return source;
}

type PaneOverrides = Partial<DocumentSessionsCommentsPaneProps> & {
  sessionIds?: readonly string[];
};

function renderPane(
  overrides: PaneOverrides = {},
  prepare: (source: ReturnType<typeof documentSource>) => void = () => undefined
) {
  const source = documentSource();
  prepare(source);
  mocks.source = source;
  const view = render(
    <AppCoreStoryProviders>
      <Pane {...overrides} />
    </AppCoreStoryProviders>
  );
  return {
    rerender: (next: PaneOverrides) =>
      view.rerender(
        <AppCoreStoryProviders>
          <Pane {...next} />
        </AppCoreStoryProviders>
      ),
    source,
  };
}

function Pane({ sessionIds = [SESSION], ...overrides }: PaneOverrides) {
  const drafts = useCommentsPaneDrafts(`${DOCUMENT}:sessions`);
  const { read, sources } = useDocumentSessionsCommentsRead({
    active: true,
    documentId: DOCUMENT,
    renderedSessionIds: sessionIds,
  });
  return (
    <>
      {sources}
      <span data-session-read={read.sessionReports.get(SESSION)?.status} />
      <DocumentSessionsCommentsPane
        addressedThreadId={undefined}
        composerTarget={null}
        coverageNote={null}
        documentId={DOCUMENT}
        drafts={drafts}
        onRevealTraceAnchor={vi.fn()}
        read={read}
        selectTabThenReveal={vi.fn()}
        {...overrides}
      />
    </>
  );
}

function selectionOn(
  target: TraceCommentDraftTarget["target"]
): TraceCommentDraftTarget {
  return {
    anchor: { id: "selection", label: "Ran", trace: SELECTION },
    target,
  };
}

function scrolledTo(threadId: string): boolean {
  return scrollIntoView.mock.contexts.some(
    (element) =>
      element instanceof Element && element.contains(cardOf(threadId))
  );
}

async function comment(text: string) {
  const user = userEvent.setup();
  await user.type(
    screen.getByRole("textbox", { name: "Comment on Ran" }),
    text
  );
  await user.click(screen.getByRole("button", { name: "Comment" }));
}

const cardOf = (threadId: string) =>
  document.querySelector<HTMLElement>(`[data-thread-id="${threadId}"]`);

const originalScrollIntoView = Element.prototype.scrollIntoView;
const scrollIntoView = vi.fn();

beforeEach(() => {
  scrollIntoView.mockClear();
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(() => {
  Element.prototype.scrollIntoView = originalScrollIntoView;
  globalThis.localStorage.clear();
});

describe("a switched org's Sessions-tab comments rail (PLN-2250 T-4.5)", () => {
  it("lists the document timeline's threads and the rendered Sessions', not the document's own (AC-006)", async () => {
    const { source } = renderPane();

    expect(
      await screen.findByText(`Body of ${TIMELINE_THREAD.id}`)
    ).toBeVisible();
    expect(
      await screen.findByText(`Body of ${SESSION_THREAD.id}`)
    ).toBeVisible();
    expect(cardOf(DOCUMENT_THREAD.id)).toBeNull();
    expect(source.list).toHaveBeenCalledWith(
      DOCUMENT,
      expect.objectContaining({ surface: CommentSurface.DocumentTimeline })
    );
  });

  it("previews images on the timeline's and the rendered Sessions' comments", async () => {
    const timelineImage = imageAttachment("timeline-image");
    const sessionImage = imageAttachment("session-image");
    renderPane({}, (source) => {
      source.list.mockImplementation((targetId) =>
        targetId === DOCUMENT
          ? page(DOCUMENT, [withImage(TIMELINE_THREAD, timelineImage)])
          : page(SESSION_ARTIFACT, [withImage(SESSION_THREAD, sessionImage)])
      );
      resolveImagesFor(source);
    });

    expect(
      await screen.findByRole("img", { name: timelineImage.name })
    ).toBeVisible();
    expect(
      await screen.findByRole("img", { name: sessionImage.name })
    ).toBeVisible();
  });

  it("selects a linked trace thread once its Session's card renders, and scrolls to it then (AC-008)", async () => {
    const linked = { addressedThreadId: TIMELINE_THREAD.id };
    const { rerender } = renderPane({ ...linked, sessionIds: [] });
    await waitFor(() =>
      expect(
        document.querySelector('section[aria-busy="false"]')
      ).not.toBeNull()
    );
    expect(cardOf(TIMELINE_THREAD.id)).toBeNull();

    rerender({ ...linked, sessionIds: [SESSION] });

    await waitFor(() => expect(scrolledTo(TIMELINE_THREAD.id)).toBe(true));
    expect(
      cardOf(TIMELINE_THREAD.id)?.querySelector('[aria-current="true"]')
    ).not.toBeNull();
  });

  it("selects a linked Session thread only once the timeline's read lands too (AC-008)", async () => {
    let landTimeline: () => void = () => undefined;
    renderPane({ addressedThreadId: SESSION_THREAD.id }, (source) => {
      const listed = source.list.getMockImplementation();
      source.list.mockImplementation((targetId, options = {}) => {
        if (options.surface !== CommentSurface.DocumentTimeline) {
          return listed?.(targetId, options) ?? page(targetId, []);
        }
        return new Promise((resolve) => {
          landTimeline = () => resolve(page(DOCUMENT, [TIMELINE_THREAD]));
        });
      });
    });
    await waitFor(() =>
      expect(
        document.querySelector(
          `[data-session-read="${CommentsPaneLoadStatus.Ready}"]`
        )
      ).not.toBeNull()
    );

    expect(cardOf(SESSION_THREAD.id)).toBeNull();
    expect(scrollIntoView).not.toHaveBeenCalled();

    act(() => landTimeline());

    await waitFor(() => expect(scrolledTo(SESSION_THREAD.id)).toBe(true));
    expect(
      cardOf(SESSION_THREAD.id)?.querySelector('[aria-current="true"]')
    ).not.toBeNull();
  });

  it("writes a thread on a rendered Session's selection to that Session's artifact (AC-007)", async () => {
    const { source } = renderPane({
      composerTarget: selectionOn({
        id: SESSION,
        type: CommentTargetType.Session,
      }),
    });
    await screen.findByText(`Body of ${SESSION_THREAD.id}`);

    await comment("Flaky?");

    await waitFor(() =>
      expect(source.createThread).toHaveBeenCalledExactlyOnceWith(
        SESSION_ARTIFACT,
        expect.objectContaining({ body: "Flaky?" })
      )
    );
  });

  it("writes any other selection to the document timeline (AC-007)", async () => {
    const { source } = renderPane({
      composerTarget: selectionOn({
        id: DOCUMENT,
        type: CommentTargetType.Document,
      }),
    });
    await screen.findByText(`Body of ${TIMELINE_THREAD.id}`);

    await comment("Flaky?");

    await waitFor(() =>
      expect(source.createThread).toHaveBeenCalledExactlyOnceWith(
        DOCUMENT,
        expect.objectContaining({
          body: "Flaky?",
          surface: CommentSurface.DocumentTimeline,
        })
      )
    );
  });
});
