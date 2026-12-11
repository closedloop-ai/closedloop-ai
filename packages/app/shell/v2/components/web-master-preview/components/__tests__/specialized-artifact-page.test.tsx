import type { GenericArtifactListShellProps } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { useArtifactListShellState } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-state";
import type { GenericArtifactDetailShellProps } from "@repo/app/shared/components/generic-artifact-surface/preview/components/generic-artifact-detail-shell";
import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { PageUrlNavigation } from "@repo/app/shared/test-fixtures/page-url-navigation";
import { issueV2Comments } from "@repo/app/shell/v2/components/web-master-preview/components/issue-v2-artifact-specialization";
import { detailSpecializationForKind } from "@repo/app/shell/v2/components/web-master-preview/components/specialized-artifact-detail";
import { artifactsForKind } from "@repo/app/shell/v2/components/web-master-preview/components/specialized-artifact-fixtures";
import type { SpecializedArtifactKind } from "@repo/app/shell/v2/components/web-master-preview/components/specialized-artifact-kinds";
import {
  getSpecializedArtifactFixture,
  getSpecializedArtifactTrace,
  SpecializedArtifactPage,
  SpecializedArtifactTabContent,
} from "@repo/app/shell/v2/components/web-master-preview/components/specialized-artifact-page";
import type * as RouteResolution from "@repo/app/shell/v2/components/web-master-preview/components/specialized-artifact-route-resolution";
import { resolveSpecializedArtifactForRoute } from "@repo/app/shell/v2/components/web-master-preview/components/specialized-artifact-route-resolution";
import { setProjectArtifactTitle } from "@repo/app/shell/v2/components/web-master-preview/projects/project-artifacts";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ADD_BUTTON_PATTERN = /^Add /;

type PageStubs = {
  detail: GenericArtifactDetailShellProps | null;
  list: GenericArtifactListShellProps | null;
};

const stubs = vi.hoisted<PageStubs>(() => ({ detail: null, list: null }));

vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells",
  async (importOriginal) => {
    const original = await importOriginal<Record<string, unknown>>();
    return {
      ...original,
      GenericArtifactListShell: (props: GenericArtifactListShellProps) => {
        stubs.list = props;
        return <div data-testid="list-shell" />;
      },
    };
  }
);

vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/preview/components/generic-artifact-detail-shell",
  async (importOriginal) => {
    const original = await importOriginal<Record<string, unknown>>();
    return {
      ...original,
      GenericArtifactDetailShell: (props: GenericArtifactDetailShellProps) => {
        stubs.detail = props;
        return (
          <div data-testid="detail-shell">
            {props.panels?.artifact}
            <span data-testid="detail-tab">{props.initialTab}</span>
          </div>
        );
      },
    };
  }
);

vi.mock(
  "@repo/app/shell/v2/components/web-master-preview/components/page-chrome",
  () => ({
    PageChrome: (props: {
      actions?: ReactNode;
      breadcrumbs: readonly {
        editableLabel?: string;
        isCurrent?: boolean;
        label: string;
        onLabelChange?: (label: string) => void;
        onSelect?: () => void;
      }[];
      children: ReactNode;
    }) => (
      <div>
        <nav>
          {props.breadcrumbs.map((crumb) =>
            crumb.onSelect ? (
              <button key={crumb.label} onClick={crumb.onSelect} type="button">
                {crumb.label}
              </button>
            ) : (
              <span data-testid="crumb-current" key={crumb.label}>
                {crumb.label}
              </span>
            )
          )}
          {props.breadcrumbs.map((crumb) =>
            crumb.onLabelChange ? (
              <button
                key={`rename-${crumb.label}`}
                onClick={() => crumb.onLabelChange?.("Renamed")}
                type="button"
              >
                rename
              </button>
            ) : null
          )}
        </nav>
        <div data-testid="actions">{props.actions}</div>
        {props.children}
      </div>
    ),
  })
);

vi.mock(
  "@repo/app/shell/v2/components/web-master-preview/components/agent-artifact-specialization",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    AgentArtifactCanvas: () => <div data-testid="agent-canvas" />,
  })
);

vi.mock(
  "@repo/app/shell/v2/components/web-master-preview/components/issue-v2-artifact-specialization",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    IssueV2ArtifactCanvas: (props: {
      onSelectComment: (commentId: string) => void;
    }) => (
      <button
        data-testid="issue-v2-canvas"
        onClick={() => props.onSelectComment("issue-comment")}
        type="button"
      >
        issue v2
      </button>
    ),
  })
);

vi.mock(
  "@repo/app/shell/v2/components/web-master-preview/components/prototype-artifact-specialization",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    PrototypeArtifactCanvas: (props: {
      commentsOpen: boolean;
      onCommentsOpenChange: (open: boolean) => void;
    }) => (
      <button
        data-comments-open={String(props.commentsOpen)}
        data-testid="prototype-canvas"
        onClick={() => props.onCommentsOpenChange(!props.commentsOpen)}
        type="button"
      >
        prototype
      </button>
    ),
  })
);

vi.mock(
  "@repo/app/shell/v2/components/web-master-preview/components/specialized-artifact-detail",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    DocumentArtifactCanvas: (props: {
      onAddInlineComment: (request: {
        anchorPreview: string;
        commentId: string;
      }) => void;
      onSelectInlineComment: (commentId: string) => void;
      selectionRequest: { commentId: string; nonce: number } | null;
    }) => (
      <div data-testid="document-canvas">
        <span data-testid="document-selection">
          {props.selectionRequest?.commentId ?? "none"}
        </span>
        <button
          onClick={() =>
            props.onAddInlineComment({
              anchorPreview: "anchor words",
              commentId: "document-comment-1",
            })
          }
          type="button"
        >
          add inline
        </button>
        <button
          onClick={() => props.onSelectInlineComment("document-comment-1")}
          type="button"
        >
          select inline
        </button>
      </div>
    ),
    SpecializedArtifactCanvas: (props: { kind: string }) => (
      <div data-testid="generic-canvas">{props.kind}</div>
    ),
  })
);

vi.mock(
  "@repo/app/shell/v2/components/web-master-preview/components/specialized-artifact-route-resolution",
  async (importOriginal) => {
    const original = await importOriginal<Record<string, unknown>>();
    return {
      ...original,
      resolveSpecializedArtifactForRoute: vi.fn(
        original.resolveSpecializedArtifactForRoute as (
          input: unknown
        ) => unknown
      ),
    };
  }
);

vi.mock(
  "@repo/app/shell/v2/components/web-master-preview/projects/project-artifacts",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    setProjectArtifactTitle: vi.fn(),
  })
);

function listProps(): GenericArtifactListShellProps {
  if (!stubs.list) {
    throw new Error("list shell was not rendered");
  }
  return stubs.list;
}

function detailProps(): GenericArtifactDetailShellProps {
  if (!stubs.detail) {
    throw new Error("detail shell was not rendered");
  }
  return stubs.detail;
}

function firstArtifact(kind: SpecializedArtifactKind): GenericArtifact {
  const first = artifactsForKind(kind)[0];
  if (!first) {
    throw new Error(`no fixtures for ${kind}`);
  }
  return first;
}

function setUrl(url: string) {
  window.history.replaceState({}, "", url);
}

function currentSearch(): URLSearchParams {
  return new URLSearchParams(window.location.search);
}

function openFirstArtifact(kind: SpecializedArtifactKind) {
  const artifact = firstArtifact(kind);
  act(() => {
    listProps().onOpenArtifact(artifact);
  });
  return artifact;
}

beforeEach(async () => {
  stubs.detail = null;
  stubs.list = null;
  const actual = await vi.importActual<typeof RouteResolution>(
    "@repo/app/shell/v2/components/web-master-preview/components/specialized-artifact-route-resolution"
  );
  vi.mocked(resolveSpecializedArtifactForRoute)
    .mockReset()
    .mockImplementation(actual.resolveSpecializedArtifactForRoute);
  vi.mocked(setProjectArtifactTitle).mockClear();
  setUrl("/p/web-master/issues");
});

afterEach(() => {
  cleanup();
});

describe("SpecializedArtifactPage list view", () => {
  it.each([
    ["sessions", "Sessions", "session", "sessions"],
    ["documents", "Documents", "document", "documents"],
    ["issues", "Issues", "issue", "issues"],
    ["issues-v2", "Issues v2", "issue", "issues"],
    ["agents", "Agentic Components", "agentic component", "agentic components"],
    ["prototypes", "Prototypes", "prototype", "prototypes"],
  ] as const)(
    "labels the %s list with its breadcrumb and selection nouns",
    (kind, label, singular, plural) => {
      render(<SpecializedArtifactPage kind={kind} />);
      expect(screen.getByTestId("crumb-current").textContent).toBe(label);
      expect(listProps().selectionNoun).toEqual({ plural, singular });
      expect(listProps().showAddArtifactButton).toBe(false);
    }
  );

  it("offers Add and inline create on issues but no board add button on sessions", () => {
    render(<SpecializedArtifactPage kind="issues" />);
    expect(screen.getByRole("button", { name: "Add issue" })).toBeTruthy();
    expect(listProps().inlineCreate).toEqual({
      enabled: true,
      label: "Add issue",
    });
    expect(listProps().showBoardAddButton).toBe(true);
    expect(listProps().legacyColumnAliases).toBeUndefined();
    expect(listProps().legacyMetricAliases).toBeUndefined();
    cleanup();
    render(<SpecializedArtifactPage kind="sessions" />);
    expect(
      screen.queryByRole("button", { name: ADD_BUTTON_PATTERN })
    ).toBeNull();
    expect(listProps().inlineCreate).toBeUndefined();
    expect(listProps().showBoardAddButton).toBe(false);
  });

  it("enables inline create for issues-v2 and leaves it off for documents", () => {
    render(<SpecializedArtifactPage kind="issues-v2" />);
    expect(listProps().inlineCreate).toEqual({
      enabled: true,
      label: "Add issue",
    });
    cleanup();
    render(<SpecializedArtifactPage kind="documents" />);
    expect(screen.getByRole("button", { name: "Add document" })).toBeTruthy();
    expect(listProps().inlineCreate).toBeUndefined();
  });

  it.each([
    ["issues", "sprint"],
    ["issues", "estimate"],
    ["issues-v2", "sprint"],
    ["issues-v2", "estimate"],
  ] as const)(
    "drops retired linked state from the %s list for %s and leaves the link as opened",
    (kind, retiredColumnId) => {
      const query = new URLSearchParams({
        columns: `name,${retiredColumnId}`,
        extensionFilters: JSON.stringify({
          [retiredColumnId]: { selectedValues: ["legacy"] },
        }),
        group: retiredColumnId,
        sort: retiredColumnId,
      });
      setUrl(`/p/web-master/${kind}?${query}`);
      render(<SpecializedArtifactPage kind={kind} />, {
        wrapper: PageUrlNavigation,
      });
      const { result } = renderHook(
        () =>
          useArtifactListShellState({
            configuredColumns: listProps().additionalColumns ?? [],
            dateDimensionPresent: false,
            defaultGroupBy: "none",
            retiredColumnIds: listProps().retiredColumnIds,
            summaryMetricDefinitions: [],
          }),
        { wrapper: PageUrlNavigation }
      );

      expect(result.current.groupBy).toBe("none");
      expect(result.current.sortActive).toBe(false);
      expect(result.current.extensionFilters).toEqual({});
      expect(globalThis.window.location.search).toBe(`?${query}`);
    }
  );

  it("keeps the legacy cost column and metric aliases for sessions only", () => {
    render(<SpecializedArtifactPage kind="sessions" />);
    expect(listProps().legacyColumnAliases).toEqual({
      cost: [
        "autonomy",
        "related-branches",
        "api-cost",
        "estimated-subscription-cost",
        "total-estimated-cost",
      ],
    });
    expect(listProps().legacyMetricAliases).toEqual({
      "completion-rate": [],
      "median-cost": [],
      "median-duration": [],
      "total-cost": [
        "api-cost",
        "estimated-subscription-cost",
        "total-estimated-cost",
      ],
    });
  });

  it("passes the kind's fixtures to the list", () => {
    render(<SpecializedArtifactPage kind="documents" />);
    expect(listProps().artifacts.map((artifact) => artifact.id)).toEqual(
      artifactsForKind("documents").map((artifact) => artifact.id)
    );
  });

  it("opens the create flow through the Add button and records it in the URL", () => {
    render(<SpecializedArtifactPage kind="issues" />);
    expect(listProps().addArtifactOpen).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Add issue" }));
    expect(listProps().addArtifactOpen).toBe(true);
    expect(currentSearch().get("create")).toBe("open");
    act(() => {
      listProps().onAddArtifactOpenChange?.(false);
    });
    expect(listProps().addArtifactOpen).toBe(false);
    expect(currentSearch().has("create")).toBe(false);
  });

  it("replaces the collection when the list reports changed artifacts", () => {
    render(<SpecializedArtifactPage kind="issues" />);
    const trimmed = listProps().artifacts.slice(0, 2);
    act(() => {
      listProps().onArtifactsChange?.(trimmed);
    });
    expect(listProps().artifacts).toEqual(trimmed);
  });

  it("builds artifact hrefs from the route key and first tab", () => {
    render(<SpecializedArtifactPage kind="issues" />);
    const artifact = firstArtifact("issues");
    expect(listProps().onOpenArtifactHref?.(artifact)).toBe(
      `/p/web-master/issues/${artifact.slug}?tab=artifact`
    );
    cleanup();
    render(<SpecializedArtifactPage kind="sessions" />);
    const session = firstArtifact("sessions");
    expect(listProps().onOpenArtifactHref?.(session)).toBe(
      `/p/web-master/sessions/${session.id}?tab=details`
    );
  });

  it("derives related sessions from the detail specialization", () => {
    render(<SpecializedArtifactPage kind="documents" />);
    const artifact = firstArtifact("documents");
    expect(listProps().relatedSessionsForArtifact?.(artifact)).toEqual(
      detailSpecializationForKind("documents", artifact).sessionTrace
    );
  });
});

describe("SpecializedArtifactPage opening and leaving an artifact", () => {
  it("opens an artifact on its first tab, shows its breadcrumb, and writes the path", () => {
    render(<SpecializedArtifactPage kind="issues" />);
    const artifact = openFirstArtifact("issues");
    expect(screen.getByTestId("detail-shell")).toBeTruthy();
    expect(screen.getByTestId("detail-tab").textContent).toBe("artifact");
    expect(screen.getByTestId("crumb-current").textContent).toBe(
      `${artifact.slug} ${artifact.title}`
    );
    expect(window.location.pathname).toBe(
      `/p/web-master/issues/${artifact.slug}`
    );
    expect(currentSearch().get("tab")).toBe("artifact");
    expect(currentSearch().has("comments")).toBe(false);
  });

  it("starts sessions on the details tab, withholds the comments toggle, and gives them no artifact panel", () => {
    render(<SpecializedArtifactPage kind="sessions" />);
    openFirstArtifact("sessions");
    expect(detailProps().initialTab).toBe("details");
    expect(detailProps().panels).toBeUndefined();
    expect(detailProps().tabs).toEqual(["details", "sessions", "activity"]);
    expect(detailProps().commentsOpen).toBe(false);
    expect(
      screen.queryByRole("button", { name: "Show comments rail" })
    ).toBeNull();
  });

  it("forbids renaming a session from the breadcrumb but allows it for other kinds", () => {
    render(<SpecializedArtifactPage kind="sessions" />);
    openFirstArtifact("sessions");
    expect(screen.queryByRole("button", { name: "rename" })).toBeNull();
    cleanup();
    render(<SpecializedArtifactPage kind="issues" />);
    openFirstArtifact("issues");
    expect(screen.getByRole("button", { name: "rename" })).toBeTruthy();
  });

  it("renames the open artifact, the collection entry, and the project title record", () => {
    render(<SpecializedArtifactPage kind="issues" />);
    const artifact = openFirstArtifact("issues");
    fireEvent.click(screen.getByRole("button", { name: "rename" }));
    expect(screen.getByTestId("crumb-current").textContent).toBe(
      `${artifact.slug} Renamed`
    );
    expect(setProjectArtifactTitle).toHaveBeenCalledWith(artifact, "Renamed");
    fireEvent.click(screen.getByRole("button", { name: "Issues" }));
    expect(
      listProps().artifacts.find((candidate) => candidate.id === artifact.id)
        ?.title
    ).toBe("Renamed");
  });

  it("returns to the list from the first breadcrumb and clears the artifact from the URL", () => {
    render(<SpecializedArtifactPage kind="issues" />);
    openFirstArtifact("issues");
    fireEvent.click(screen.getByRole("button", { name: "Issues" }));
    expect(screen.getByTestId("list-shell")).toBeTruthy();
    expect(window.location.pathname).toBe("/p/web-master/issues");
    expect(window.location.search).toBe("");
  });

  it("resets comment requests when another artifact is opened", () => {
    render(<SpecializedArtifactPage kind="documents" />);
    openFirstArtifact("documents");
    fireEvent.click(screen.getByRole("button", { name: "select inline" }));
    expect(detailProps().artifactCommentSelectionRequest?.commentId).toBe(
      "document-comment-1"
    );
    fireEvent.click(screen.getByRole("button", { name: "Documents" }));
    openFirstArtifact("documents");
    expect(detailProps().artifactCommentSelectionRequest).toBeNull();
    expect(detailProps().artifactCommentDraftRequest).toBeNull();
    expect(detailProps().commentsOpen).toBe(false);
    expect(screen.getByTestId("document-selection").textContent).toBe("none");
  });
});

describe("SpecializedArtifactPage detail callbacks", () => {
  it("toggles the comments rail from the toolbar button and mirrors it in the URL", () => {
    render(<SpecializedArtifactPage kind="issues" />);
    openFirstArtifact("issues");
    const toggle = screen.getByRole("button", { name: "Show comments rail" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    expect(detailProps().commentsOpen).toBe(true);
    expect(currentSearch().get("comments")).toBe("open");
    fireEvent.click(screen.getByRole("button", { name: "Hide comments rail" }));
    expect(detailProps().commentsOpen).toBe(false);
    expect(currentSearch().has("comments")).toBe(false);
  });

  it("follows the shell's own comments open changes", () => {
    render(<SpecializedArtifactPage kind="issues" />);
    openFirstArtifact("issues");
    act(() => {
      detailProps().onCommentsOpenChange(true);
    });
    expect(detailProps().commentsOpen).toBe(true);
    expect(currentSearch().get("comments")).toBe("open");
  });

  it("clears comment state when the Details tab is selected", () => {
    render(<SpecializedArtifactPage kind="issues" />);
    openFirstArtifact("issues");
    act(() => {
      detailProps().onCommentsOpenChange(true);
    });
    act(() => {
      detailProps().onSelectSessionComment?.("c1", 3);
    });
    act(() => {
      detailProps().onActiveTabChange?.("details");
    });
    expect(detailProps().initialTab).toBe("details");
    expect(detailProps().commentsOpen).toBe(false);
    const search = currentSearch();
    expect(search.get("tab")).toBe("details");
    expect(search.has("comment")).toBe(false);
    expect(search.has("comments")).toBe(false);
    expect(search.has("traceRow")).toBe(false);
  });

  it("keeps comment state when another tab is selected", () => {
    render(<SpecializedArtifactPage kind="issues" />);
    openFirstArtifact("issues");
    act(() => {
      detailProps().onCommentsOpenChange(true);
    });
    act(() => {
      detailProps().onActiveTabChange?.("sessions");
    });
    expect(detailProps().commentsOpen).toBe(true);
    expect(currentSearch().get("tab")).toBe("sessions");
    expect(currentSearch().get("comments")).toBe("open");
  });

  it("hides the comments toggle and rail on the Details tab", () => {
    render(<SpecializedArtifactPage kind="issues" />);
    openFirstArtifact("issues");
    act(() => {
      detailProps().onCommentsOpenChange(true);
    });
    act(() => {
      detailProps().onActiveTabChange?.("details");
    });
    expect(
      screen.queryByRole("button", { name: "Show comments rail" })
    ).toBeNull();
    expect(detailProps().commentsOpen).toBe(false);
  });

  it("records session comment selections with the sessions tab and trace row", () => {
    render(<SpecializedArtifactPage kind="issues" />);
    openFirstArtifact("issues");
    act(() => {
      detailProps().onSelectSessionComment?.("c9", 4);
    });
    const search = currentSearch();
    expect(search.get("comment")).toBe("c9");
    expect(search.get("comments")).toBe("open");
    expect(search.get("tab")).toBe("sessions");
    expect(search.get("traceRow")).toBe("4");
  });

  it("forwards artifact comment selections to the document canvas and the URL", () => {
    render(<SpecializedArtifactPage kind="documents" />);
    const artifact = openFirstArtifact("documents");
    const [comment] = issueV2Comments(artifact);
    expect(comment).toBeDefined();
    act(() => {
      if (comment) {
        detailProps().onSelectArtifactComment?.(comment);
      }
    });
    expect(screen.getByTestId("document-selection").textContent).toBe(
      comment?.id
    );
    expect(currentSearch().get("comment")).toBe(comment?.id);
    expect(currentSearch().get("comments")).toBe("open");
  });

  it("tracks version changes", () => {
    render(<SpecializedArtifactPage kind="issues" />);
    openFirstArtifact("issues");
    expect(detailProps().initialVersion).toBeNull();
    act(() => {
      detailProps().onVersionChange?.("3");
    });
    expect(detailProps().initialVersion).toBe("3");
    expect(currentSearch().get("version")).toBe("3");
  });

  it("opens the comments rail with a draft request when an inline comment is added", () => {
    render(<SpecializedArtifactPage kind="documents" />);
    openFirstArtifact("documents");
    fireEvent.click(screen.getByRole("button", { name: "add inline" }));
    expect(detailProps().artifactCommentDraftRequest).toMatchObject({
      anchorPreview: "anchor words",
      commentId: "document-comment-1",
    });
    expect(detailProps().commentsOpen).toBe(true);
    expect(currentSearch().get("comment")).toBe("document-comment-1");
    expect(currentSearch().get("comments")).toBe("open");
  });

  it("opens the rail and requests selection when an inline comment is selected", () => {
    render(<SpecializedArtifactPage kind="documents" />);
    openFirstArtifact("documents");
    fireEvent.click(screen.getByRole("button", { name: "select inline" }));
    expect(detailProps().artifactCommentSelectionRequest).toMatchObject({
      commentId: "document-comment-1",
    });
    expect(detailProps().commentsOpen).toBe(true);
    expect(currentSearch().get("comment")).toBe("document-comment-1");
  });

  it("supplies issues-v2 comments and presentation only for issues-v2", () => {
    render(<SpecializedArtifactPage kind="issues-v2" />);
    const artifact = openFirstArtifact("issues-v2");
    expect(detailProps().initialComments).toEqual({
      artifact: issueV2Comments(artifact),
    });
    expect(detailProps().presentation?.comments?.artifactTitle).toBe(
      "Issue comments"
    );
    cleanup();
    render(<SpecializedArtifactPage kind="issues" />);
    openFirstArtifact("issues");
    expect(detailProps().initialComments).toBeUndefined();
    expect(detailProps().presentation).toBeUndefined();
  });

  it("passes the specialization's details and session trace to the shell", () => {
    render(<SpecializedArtifactPage kind="documents" />);
    const artifact = openFirstArtifact("documents");
    const expected = detailSpecializationForKind("documents", artifact);
    expect(detailProps().sessionTrace).toEqual(expected.sessionTrace);
    expect(detailProps().details?.additionalRows).toEqual(
      expected.details?.additionalRows
    );
    expect(detailProps().tabs).toEqual(["artifact", "details", "sessions"]);
  });

  it("lets the prototype canvas toggle the comments rail", () => {
    render(<SpecializedArtifactPage kind="prototypes" />);
    openFirstArtifact("prototypes");
    const canvas = screen.getByTestId("prototype-canvas");
    expect(canvas.getAttribute("data-comments-open")).toBe("false");
    fireEvent.click(canvas);
    expect(
      screen.getByTestId("prototype-canvas").getAttribute("data-comments-open")
    ).toBe("true");
  });
});

describe("SpecializedArtifactPage route restore", () => {
  it("restores an open artifact, tab, comments, version, and trace row from the URL", () => {
    const artifact = firstArtifact("issues");
    setUrl(
      `/p/web-master/issues/${artifact.slug}?tab=sessions&comments=open&comment=cc&traceRow=2&version=3`
    );
    render(<SpecializedArtifactPage kind="issues" />);
    expect(screen.getByTestId("detail-shell")).toBeTruthy();
    expect(detailProps().artifact.id).toBe(artifact.id);
    expect(detailProps().initialTab).toBe("sessions");
    expect(detailProps().commentsOpen).toBe(true);
    expect(detailProps().initialVersion).toBe("3");
    expect(detailProps().initialTraceJumpRequest?.row).toBe(2);
    expect(detailProps().artifactCommentSelectionRequest?.commentId).toBe("cc");
    expect(resolveSpecializedArtifactForRoute).not.toHaveBeenCalled();
  });

  it("falls back to the first tab when the URL tab is not offered by the kind", () => {
    const artifact = firstArtifact("issues");
    setUrl(`/p/web-master/issues/${artifact.slug}?tab=activity`);
    render(<SpecializedArtifactPage kind="issues" />);
    expect(detailProps().initialTab).toBe("artifact");
  });

  it("opens the artifact on the first tab and without comment requests when the URL names only the artifact", () => {
    const artifact = firstArtifact("issues");
    setUrl(`/p/web-master/issues/${artifact.id}`);
    render(<SpecializedArtifactPage kind="issues" />);
    expect(detailProps().artifact.id).toBe(artifact.id);
    expect(detailProps().initialTab).toBe("artifact");
    expect(detailProps().commentsOpen).toBe(false);
    expect(detailProps().initialTraceJumpRequest).toBeNull();
    expect(detailProps().artifactCommentSelectionRequest).toBeNull();
    expect(detailProps().initialVersion).toBeNull();
  });

  it("reads the legacy artifact and firstInvocation parameters and rewrites the URL to the path form", () => {
    const artifact = firstArtifact("issues");
    setUrl(`/p/web-master/issues?artifact=${artifact.id}&firstInvocation=3`);
    render(<SpecializedArtifactPage kind="issues" />);
    expect(detailProps().artifact.id).toBe(artifact.id);
    expect(detailProps().initialTraceJumpRequest?.row).toBe(3);
    expect(window.location.pathname).toBe(
      `/p/web-master/issues/${artifact.slug}`
    );
    expect(currentSearch().has("artifact")).toBe(false);
  });

  it("prefers the traceRow parameter over the legacy firstInvocation", () => {
    const artifact = firstArtifact("issues");
    setUrl(
      `/p/web-master/issues/${artifact.slug}?traceRow=1&firstInvocation=5`
    );
    render(<SpecializedArtifactPage kind="issues" />);
    expect(detailProps().initialTraceJumpRequest?.row).toBe(1);
  });

  it.each(["abc", "-1", "1.5"])(
    "ignores the invalid legacy firstInvocation %s",
    (value) => {
      const artifact = firstArtifact("issues");
      setUrl(`/p/web-master/issues/${artifact.slug}?firstInvocation=${value}`);
      render(<SpecializedArtifactPage kind="issues" />);
      expect(detailProps().initialTraceJumpRequest).toBeNull();
    }
  );

  it("accepts a legacy firstInvocation of zero", () => {
    const artifact = firstArtifact("issues");
    setUrl(`/p/web-master/issues/${artifact.slug}?firstInvocation=0`);
    render(<SpecializedArtifactPage kind="issues" />);
    expect(detailProps().initialTraceJumpRequest?.row).toBe(0);
  });

  it("opens the create flow from the URL on the list", () => {
    setUrl("/p/web-master/issues?create=open");
    render(<SpecializedArtifactPage kind="issues" />);
    expect(listProps().addArtifactOpen).toBe(true);
  });

  it("stays on the list when the route names an unknown artifact", () => {
    setUrl("/p/web-master/issues/NOPE-1");
    render(<SpecializedArtifactPage kind="issues" />);
    expect(screen.getByTestId("list-shell")).toBeTruthy();
    expect(resolveSpecializedArtifactForRoute).toHaveBeenCalledWith({
      kind: "issues",
      projectId: null,
      routeKey: "NOPE-1",
    });
  });

  it("resolves an artifact outside the collection through the project parameter", () => {
    const projectArtifact = {
      ...firstArtifact("issues"),
      id: "project-scoped-id",
      slug: "PRJ-1",
      title: "Project scoped",
    };
    vi.mocked(resolveSpecializedArtifactForRoute).mockReturnValue(
      projectArtifact
    );
    setUrl("/p/web-master/issues/PRJ-1?project=proj-9");
    render(<SpecializedArtifactPage kind="issues" />);
    expect(resolveSpecializedArtifactForRoute).toHaveBeenCalledWith({
      kind: "issues",
      projectId: "proj-9",
      routeKey: "PRJ-1",
    });
    expect(detailProps().artifact).toEqual(projectArtifact);
  });

  it("overrides a session title from sessionTitle, trimmed, and ignores blank values", () => {
    const session = firstArtifact("sessions");
    setUrl(
      `/p/web-master/sessions/${session.id}?sessionTitle=${encodeURIComponent("  Custom title  ")}`
    );
    render(<SpecializedArtifactPage kind="sessions" />);
    expect(detailProps().artifact.title).toBe("Custom title");
    cleanup();
    setUrl(
      `/p/web-master/sessions/${session.id}?sessionTitle=${encodeURIComponent("   ")}`
    );
    render(<SpecializedArtifactPage kind="sessions" />);
    expect(detailProps().artifact.title).toBe(session.title);
  });

  it("ignores sessionTitle on kinds other than sessions", () => {
    const artifact = firstArtifact("issues");
    setUrl(`/p/web-master/issues/${artifact.slug}?sessionTitle=Hijack`);
    render(<SpecializedArtifactPage kind="issues" />);
    expect(detailProps().artifact.title).toBe(artifact.title);
  });

  it("follows browser history between the list and an artifact", () => {
    const artifact = firstArtifact("issues");
    render(<SpecializedArtifactPage kind="issues" />);
    expect(screen.getByTestId("list-shell")).toBeTruthy();
    act(() => {
      window.history.pushState({}, "", `/p/web-master/issues/${artifact.slug}`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(detailProps().artifact.id).toBe(artifact.id);
    act(() => {
      window.history.pushState({}, "", "/p/web-master/issues");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByTestId("list-shell")).toBeTruthy();
  });

  it("removes the popstate listener it added when unmounted", () => {
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    const view = render(<SpecializedArtifactPage kind="issues" />);
    const registered = added.mock.calls.find(([type]) => type === "popstate");
    expect(registered).toBeDefined();
    view.unmount();
    expect(removed).toHaveBeenCalledWith("popstate", registered?.[1]);
    added.mockRestore();
    removed.mockRestore();
  });
});

describe("SpecializedArtifactTabContent", () => {
  const artifact = firstArtifact("documents");

  it("renders the agent canvas for agents", () => {
    render(<SpecializedArtifactTabContent artifact={artifact} kind="agents" />);
    expect(screen.getByTestId("agent-canvas")).toBeTruthy();
  });

  it("renders the document canvas and forwards its handlers and selection request", () => {
    const onAddInlineComment = vi.fn();
    const onSelectComment = vi.fn();
    render(
      <SpecializedArtifactTabContent
        artifact={artifact}
        kind="documents"
        onAddInlineComment={onAddInlineComment}
        onSelectComment={onSelectComment}
        selectionRequest={{ commentId: "sel-1", nonce: 1 }}
      />
    );
    expect(screen.getByTestId("document-selection").textContent).toBe("sel-1");
    fireEvent.click(screen.getByRole("button", { name: "add inline" }));
    fireEvent.click(screen.getByRole("button", { name: "select inline" }));
    expect(onAddInlineComment).toHaveBeenCalledWith({
      anchorPreview: "anchor words",
      commentId: "document-comment-1",
    });
    expect(onSelectComment).toHaveBeenCalledWith("document-comment-1");
  });

  it("defaults the document handlers to no-ops and the selection request to none", () => {
    render(
      <SpecializedArtifactTabContent artifact={artifact} kind="documents" />
    );
    expect(screen.getByTestId("document-selection").textContent).toBe("none");
    expect(() => {
      fireEvent.click(screen.getByRole("button", { name: "add inline" }));
      fireEvent.click(screen.getByRole("button", { name: "select inline" }));
    }).not.toThrow();
  });

  it("renders the issues v2 canvas wired to onSelectComment", () => {
    const onSelectComment = vi.fn();
    render(
      <SpecializedArtifactTabContent
        artifact={artifact}
        kind="issues-v2"
        onSelectComment={onSelectComment}
      />
    );
    fireEvent.click(screen.getByTestId("issue-v2-canvas"));
    expect(onSelectComment).toHaveBeenCalledWith("issue-comment");
  });

  it("defaults the issues v2 comment handler to a no-op", () => {
    render(
      <SpecializedArtifactTabContent artifact={artifact} kind="issues-v2" />
    );
    expect(() =>
      fireEvent.click(screen.getByTestId("issue-v2-canvas"))
    ).not.toThrow();
  });

  it("renders the prototype canvas with the comments state and change handler", () => {
    const onCommentsOpenChange = vi.fn();
    render(
      <SpecializedArtifactTabContent
        artifact={artifact}
        commentsOpen
        kind="prototypes"
        onCommentsOpenChange={onCommentsOpenChange}
      />
    );
    const canvas = screen.getByTestId("prototype-canvas");
    expect(canvas.getAttribute("data-comments-open")).toBe("true");
    fireEvent.click(canvas);
    expect(onCommentsOpenChange).toHaveBeenCalledWith(false);
  });

  it("defaults the prototype comments state to closed with a no-op handler", () => {
    render(
      <SpecializedArtifactTabContent artifact={artifact} kind="prototypes" />
    );
    const canvas = screen.getByTestId("prototype-canvas");
    expect(canvas.getAttribute("data-comments-open")).toBe("false");
    expect(() => fireEvent.click(canvas)).not.toThrow();
  });

  it("renders the generic canvas for issues", () => {
    render(<SpecializedArtifactTabContent artifact={artifact} kind="issues" />);
    expect(screen.getByTestId("generic-canvas").textContent).toBe("issues");
  });
});

describe("fixture and trace lookups", () => {
  it("finds a fixture by slug or id and returns undefined for unknown keys", () => {
    const artifact = firstArtifact("issues");
    expect(getSpecializedArtifactFixture("issues", artifact.slug)?.id).toBe(
      artifact.id
    );
    expect(getSpecializedArtifactFixture("issues", artifact.id)?.slug).toBe(
      artifact.slug
    );
    expect(getSpecializedArtifactFixture("issues", "NOPE-1")).toBeUndefined();
  });

  it("returns the detail specialization's session trace", () => {
    const artifact = firstArtifact("sessions");
    expect(getSpecializedArtifactTrace("sessions", artifact)).toEqual(
      detailSpecializationForKind("sessions", artifact).sessionTrace
    );
  });
});
