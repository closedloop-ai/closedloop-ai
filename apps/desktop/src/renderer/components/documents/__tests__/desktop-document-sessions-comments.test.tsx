import {
  CommentSurface,
  CommentTargetType,
  type TraceTextAnchor,
} from "@repo/api/src/types/comment";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import {
  type ArtifactCommentsResponse,
  commentApiPaths,
} from "@repo/api/src/types/comment-thread-dto";
import { DocumentSessionsCommentsPane } from "@repo/app/documents/components/comments/document-sessions-comments-pane";
import { useDocumentSessionsCommentsRead } from "@repo/app/documents/components/comments/use-document-sessions-comments-read";
import {
  capabilitiesFor,
  makeThread,
} from "@repo/app/shared/components/comments/comments-pane.fixtures";
import { useCommentsPaneDrafts } from "@repo/app/shared/components/comments/use-comments-pane-drafts";
import type { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UNIFIED_COMMENT_WRITE_ROUTES } from "../../../../main/ipc/cloud-api-fetch-comment-routes";
import type { CloudApiFetchResult } from "../../../../shared/cloud-api-fetch-contract";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";

const DOCUMENT_ID = "0199a1b2-0000-7000-8000-00000000d001";
const SELECTION: TraceTextAnchor = {
  endOffset: 3,
  row: 7,
  selectedText: "Ran",
  sessionId: "session-unrendered",
  sourceText: "Ran",
  startOffset: 0,
  traceId: "trace-1",
  turnId: "turn-7",
};

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    addEventListener: () => undefined,
    addListener: () => undefined,
    dispatchEvent: () => false,
    matches: false,
    media: query,
    onchange: null,
    removeEventListener: () => undefined,
    removeListener: () => undefined,
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.localStorage.clear();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("the document Sessions-tab rail on Desktop (PLN-2250 T-5.6)", () => {
  it("reads the document timeline over the cloud bridge and writes a selection to an allowed route", async () => {
    const cloudApiFetch = installCloudBridge();
    render(
      <AppCoreStoryProviders>
        <DesktopAppCoreProvider>
          <SessionsRail />
        </DesktopAppCoreProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(
        cloudApiFetch.mock.calls.some(([request]) =>
          request.path.startsWith(
            `${commentApiPaths.artifactComments(DOCUMENT_ID)}?surface=${CommentSurface.DocumentTimeline}`
          )
        )
      ).toBe(true)
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Comment on Ran" }), {
      target: { value: "Flaky?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));

    await waitFor(() => expect(writes(cloudApiFetch)).toHaveLength(1));
    const [create] = writes(cloudApiFetch);
    expect(create?.path).toBe(commentApiPaths.artifactThreads(DOCUMENT_ID));
    expect(
      UNIFIED_COMMENT_WRITE_ROUTES.POST.some((route) =>
        route.test(create?.path ?? "")
      )
    ).toBe(true);
    expect(JSON.parse(create?.body ?? "{}")).toMatchObject({
      surface: CommentSurface.DocumentTimeline,
    });
  });
});

type BridgeRequest = { path: string; method?: string; body?: string };

function SessionsRail() {
  const drafts = useCommentsPaneDrafts(`${DOCUMENT_ID}:sessions`);
  const { read, sources } = useDocumentSessionsCommentsRead({
    active: true,
    documentId: DOCUMENT_ID,
    renderedSessionIds: [],
  });
  return (
    <>
      {sources}
      <DocumentSessionsCommentsPane
        addressedThreadId={undefined}
        composerTarget={{
          anchor: { id: "selection", label: "Ran", trace: SELECTION },
          target: { id: DOCUMENT_ID, type: CommentTargetType.Document },
        }}
        coverageNote={null}
        documentId={DOCUMENT_ID}
        drafts={drafts}
        onRevealTraceAnchor={vi.fn()}
        read={read}
        selectTabThenReveal={(_tab: ArtifactDetailTab, reveal) => reveal()}
      />
    </>
  );
}

function writes(cloudApiFetch: ReturnType<typeof installCloudBridge>) {
  return cloudApiFetch.mock.calls
    .map(([request]) => request)
    .filter((request) => request.method === "POST");
}

function installCloudBridge() {
  const list: ArtifactCommentsResponse = {
    artifactId: DOCUMENT_ID,
    capabilities: capabilitiesFor(CommentPolicyKey.NativeDocumentTimeline),
    nextCursor: null,
    threads: [],
  };
  const cloudApiFetch = vi.fn((request: BridgeRequest) =>
    Promise.resolve(reply(replyData(request, list)))
  );
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      cloudApiFetch,
      getDesktopAuthState: vi.fn(() =>
        Promise.resolve({
          organizationId: "org-1",
          status: DesktopAuthStatus.Authenticated,
          userId: "user-1",
        })
      ),
      onDesktopAuthStateChanged: vi.fn(() => () => undefined),
    },
  });
  return cloudApiFetch;
}

function replyData(
  request: BridgeRequest,
  list: ArtifactCommentsResponse
): unknown {
  if (request.method === "POST") {
    return makeThread({ artifactId: DOCUMENT_ID, id: "created" });
  }
  return request.path.startsWith(commentApiPaths.artifactComments(DOCUMENT_ID))
    ? list
    : [];
}

function reply(data: unknown): CloudApiFetchResult {
  return {
    bodyText: JSON.stringify({ success: true, data }),
    headers: [["content-type", "application/json"]],
    kind: "response",
    status: 200,
    statusText: "OK",
  };
}
