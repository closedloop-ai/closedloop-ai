import type { BranchDetail } from "@repo/app/branches/components/prototype-preview/mock";
import {
  AnchoredPreview,
  artifactIcons,
  InboxEmpty,
  RowAction,
} from "@repo/app/inbox/components/web-master-preview/inbox-v2-preview";
import {
  ArtifactType,
  InboxView,
  seedThreads,
  type Thread,
  viewLabels,
} from "@repo/app/inbox/components/web-master-preview/inbox-v2-threads";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@repo/app/branches/components/prototype-preview/components/branch-artifact-panel",
  () => ({
    BranchArtifactPanel: ({ detail }: { detail: BranchDetail }) => (
      <div data-testid="branch-panel">{detail.branchName}</div>
    ),
  })
);
vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-sessions-trace",
  () => ({
    ArtifactSessionsTrace: (props: {
      artifact: { id: string };
      commentAnchors: unknown[];
      onSubmitTraceComment: (comment: {
        anchorPreview: string;
        body: string;
        traceRow: number;
      }) => void;
      traceJumpRequest: { nonce: number; row: number } | null;
    }) => (
      <div data-testid="session-trace">
        <span data-testid="session-artifact">{props.artifact.id}</span>
        <span data-testid="session-anchors">{props.commentAnchors.length}</span>
        <span data-testid="session-jump">
          {`${props.traceJumpRequest?.nonce}:${props.traceJumpRequest?.row}`}
        </span>
        <button
          onClick={() =>
            props.onSubmitTraceComment({
              anchorPreview: "anchor",
              body: "trace comment body",
              traceRow: 2,
            })
          }
          type="button"
        >
          submit-trace-comment
        </button>
      </div>
    ),
  })
);
vi.mock(
  "../../../../shell/v2/components/web-master-preview/components/specialized-artifact-page",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../../shell/v2/components/web-master-preview/components/specialized-artifact-page")
      >();
    return {
      ...actual,
      SpecializedArtifactTabContent: ({
        artifact,
        kind,
      }: {
        artifact: { id: string };
        kind: string;
      }) => <div data-testid="specialized">{`${kind}:${artifact.id}`}</div>,
    };
  }
);

const OPEN_FULL_ARTIFACT_PATTERN = /Open full artifact/;

function threadOfType(type: ArtifactType): Thread {
  const found = seedThreads.find((thread) => thread.artifactType === type);
  if (!found) {
    throw new Error(`fixture needs a ${type} thread`);
  }
  return found;
}

function renderPreview(
  thread: Thread,
  overrides: Partial<{
    archived: boolean;
    bookmarked: boolean;
    view: InboxView;
    onArchive: () => void;
    onBack: () => void;
    onBookmark: () => void;
    onSessionComment: (body: string) => void;
  }> = {}
) {
  const memory = createMemoryNavigation({ initialPath: "/inbox" });
  return render(
    <NavigationProvider adapter={memory.adapter}>
      <TooltipProvider>
        <AnchoredPreview
          archived={overrides.archived ?? false}
          bookmarked={overrides.bookmarked ?? false}
          onArchive={overrides.onArchive ?? vi.fn()}
          onBack={overrides.onBack ?? vi.fn()}
          onBookmark={overrides.onBookmark ?? vi.fn()}
          onSessionComment={overrides.onSessionComment ?? vi.fn()}
          thread={thread}
          view={overrides.view ?? InboxView.All}
        />
      </TooltipProvider>
    </NavigationProvider>
  );
}

describe("inbox-v2-preview", () => {
  afterEach(() => {
    cleanup();
  });

  describe("RowAction", () => {
    it("labels the button and fires onClick", () => {
      const onClick = vi.fn();
      render(
        <TooltipProvider>
          <RowAction label="Do thing" onClick={onClick}>
            <span>icon</span>
          </RowAction>
        </TooltipProvider>
      );
      fireEvent.click(screen.getByRole("button", { name: "Do thing" }));
      expect(onClick).toHaveBeenCalledTimes(1);
    });
  });

  describe("InboxEmpty", () => {
    it("shows the inbox-zero copy for the attention view", () => {
      render(<InboxEmpty view={InboxView.Attention} />);
      expect(
        screen.getByRole("heading", { level: 2, name: "Inbox zero" })
      ).toBeTruthy();
      expect(
        screen.getByText(
          "You have resolved every comment thread that needs your attention."
        )
      ).toBeTruthy();
    });

    it("names the lower-cased view label for any other view", () => {
      render(<InboxEmpty view={InboxView.Mentions} />);
      expect(
        screen.getByRole("heading", {
          level: 2,
          name: `No ${viewLabels[InboxView.Mentions].toLowerCase()}`,
        })
      ).toBeTruthy();
      expect(
        screen.getByText(
          "No comment threads match this view and the current filters."
        )
      ).toBeTruthy();
    });
  });

  describe("artifactIcons", () => {
    it("maps every artifact type to an icon", () => {
      for (const type of Object.values(ArtifactType)) {
        expect(artifactIcons[type]).toBeDefined();
      }
    });
  });

  describe("AnchoredPreview header", () => {
    const doc = threadOfType(ArtifactType.Document);

    it("shows the artifact, anchor line, and link to the full artifact", () => {
      renderPreview(doc);
      expect(screen.getByText(doc.artifactId)).toBeTruthy();
      expect(
        screen.getByText(`Anchored to ${doc.anchor} · ${doc.anchorDetail}`)
      ).toBeTruthy();
      expect(
        screen
          .getByRole("link", { name: OPEN_FULL_ARTIFACT_PATTERN })
          .getAttribute("href")
      ).toBe(doc.href);
    });

    it("wires back, bookmark and archive buttons to their callbacks", () => {
      const onBack = vi.fn();
      const onBookmark = vi.fn();
      const onArchive = vi.fn();
      renderPreview(doc, { onArchive, onBack, onBookmark });
      fireEvent.click(
        screen.getByRole("button", { name: "Back to comment threads" })
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Bookmark notification" })
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Archive notification" })
      );
      expect(onBack).toHaveBeenCalledTimes(1);
      expect(onBookmark).toHaveBeenCalledTimes(1);
      expect(onArchive).toHaveBeenCalledTimes(1);
    });

    it("offers remove-bookmark when bookmarked", () => {
      renderPreview(doc, { bookmarked: true });
      expect(
        screen.getByRole("button", { name: "Remove bookmark" })
      ).toBeTruthy();
      expect(
        screen.queryByRole("button", { name: "Bookmark notification" })
      ).toBeNull();
    });

    it("offers restore when the thread is archived", () => {
      renderPreview(doc, { archived: true });
      expect(
        screen.getByRole("button", { name: "Restore notification" })
      ).toBeTruthy();
      expect(
        screen.queryByRole("button", { name: "Archive notification" })
      ).toBeNull();
    });

    it("offers restore in the archive view even when not marked archived", () => {
      renderPreview(doc, { view: InboxView.Archive });
      expect(
        screen.getByRole("button", { name: "Restore notification" })
      ).toBeTruthy();
    });
  });

  describe("AnchoredPreview body", () => {
    it("renders the branch panel for a known branch slug", () => {
      renderPreview(threadOfType(ArtifactType.Branch));
      expect(screen.getByTestId("branch-panel").textContent).toBe(
        "agent/synthetic-seed-generator"
      );
    });

    it("renders nothing in the body for an unknown branch slug", () => {
      renderPreview({
        ...threadOfType(ArtifactType.Branch),
        previewKey: "BR-UNKNOWN",
      });
      expect(screen.queryByTestId("branch-panel")).toBeNull();
      expect(screen.getByText(OPEN_FULL_ARTIFACT_PATTERN)).toBeTruthy();
    });

    it("renders the session trace jumped to the thread's row and forwards comment bodies", () => {
      const session = threadOfType(ArtifactType.Session);
      const onSessionComment = vi.fn();
      renderPreview(session, { onSessionComment });
      expect(screen.getByTestId("session-artifact").textContent).toBe(
        session.previewKey
      );
      expect(screen.getByTestId("session-anchors").textContent).toBe("0");
      expect(screen.getByTestId("session-jump").textContent).toBe(
        `1:${session.previewTraceRow}`
      );
      fireEvent.click(
        screen.getByRole("button", { name: "submit-trace-comment" })
      );
      expect(onSessionComment).toHaveBeenCalledWith("trace comment body");
    });

    it("renders nothing in the body for an unknown session fixture", () => {
      renderPreview({
        ...threadOfType(ArtifactType.Session),
        previewKey: "ses_missing",
      });
      expect(screen.queryByTestId("session-trace")).toBeNull();
    });

    it.each([
      [ArtifactType.Document, "documents"],
      [ArtifactType.Issue, "issues-v2"],
      [ArtifactType.Prototype, "prototypes"],
    ] as const)(
      "renders the %s fixture through the %s specialization",
      (type, kind) => {
        const thread = threadOfType(type);
        renderPreview(thread);
        const rendered = screen.getByTestId("specialized").textContent;
        expect(rendered?.startsWith(`${kind}:`)).toBe(true);
      }
    );

    it("renders nothing in the body for an unknown specialized fixture", () => {
      renderPreview({
        ...threadOfType(ArtifactType.Document),
        previewKey: "DOC-MISSING",
      });
      expect(screen.queryByTestId("specialized")).toBeNull();
    });
  });
});
