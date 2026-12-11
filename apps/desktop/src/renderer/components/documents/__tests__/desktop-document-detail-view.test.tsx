import { DocumentType } from "@repo/api/src/types/document";
import {
  DocumentDetailErrorBoundary,
  documentNotFound,
} from "@repo/app/documents/components/document-detail-error-boundary";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { type ComponentType, type ReactNode, useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import {
  type RendererExceptionReporter,
  RendererExceptionReporterProvider,
} from "../../../renderer-exception-reporter";
import { DesktopDocumentDetailView } from "../desktop-document-detail-view";

const state = vi.hoisted(() => ({
  document: null as unknown,
  authStatus: "",
  beginSignIn: vi.fn(),
  container: vi.fn(),
  containerError: null as Error | null,
  publishTitle: vi.fn(),
  hostProps: vi.fn(),
  mounts: 0,
}));

vi.mock(
  "@repo/app/documents/components/collaboration-provider-wrapper",
  () => ({
    CollaborationProviderWrapper: ({ children }: { children: ReactNode }) =>
      children,
  })
);
vi.mock(
  "@repo/app/documents/components/versioned-document-editor-container",
  () => ({
    VersionedDocumentEditorContainer: (props: {
      editor: ComponentType<{
        document: unknown;
        currentVersion: number;
        onVersionChange: (version: number) => void;
      }>;
      reportException?: (error: Error, componentStack?: string) => void;
    }) => {
      state.container(props);
      return (
        <DocumentDetailErrorBoundary reportException={props.reportException}>
          <ContainerRead editor={props.editor} />
        </DocumentDetailErrorBoundary>
      );
    },
  })
);
vi.mock(
  "@repo/app/documents/components/document-host-context",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/app/documents/components/document-host-context")
      >();
    return {
      ...actual,
      DocumentHostProvider: (
        props: Parameters<typeof actual.DocumentHostProvider>[0]
      ) => {
        state.hostProps(props);
        return actual.DocumentHostProvider(props);
      },
    };
  }
);
vi.mock("@repo/app/documents/editors/documents/detail/document-editor", () => ({
  DocumentEditor: () => <div>Shared Document editor</div>,
}));
vi.mock(
  "@repo/app/documents/editors/implementation-plans/detail/plan-editor",
  () => ({ PlanEditor: () => <div>Shared Plan editor</div> })
);
vi.mock("@repo/app/documents/editors/prds/detail/prd-editor", () => ({
  PRDEditor: () => <div>Shared PRD editor</div>,
}));
vi.mock("@repo/app/documents/editors/issues/detail/issue-editor", () => ({
  IssueEditor: () => <div>Shared Issue editor</div>,
}));
vi.mock("../../../navigation/detail-title-context", () => ({
  detailTitleKey: (kind: string, id: string) => `${kind}:${id}`,
  usePublishDetailTitle: state.publishTitle,
}));
vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    beginSignIn: state.beginSignIn,
    state: {
      status: state.authStatus,
      userId: "user-id",
      organizationId: "org-1",
    },
  }),
}));
const NOT_FOUND_SIGNAL = "not-found";

function ContainerRead({
  editor: Editor,
}: {
  editor: ComponentType<{
    document: unknown;
    currentVersion: number;
    onVersionChange: (version: number) => void;
  }>;
}) {
  useEffect(() => {
    state.mounts += 1;
  }, []);
  if (state.containerError?.message === NOT_FOUND_SIGNAL) {
    documentNotFound();
  }
  if (state.containerError) {
    throw state.containerError;
  }
  return (
    <Editor
      currentVersion={1}
      document={state.document}
      onVersionChange={vi.fn()}
    />
  );
}

function mount(
  href = "/documents/DOC-1?tab=activity&version=2",
  reportException?: RendererExceptionReporter
) {
  const navigation = createMemoryNavigation({ initialPath: href });
  const view = <DesktopDocumentDetailView slug="DOC-1" />;
  render(
    <NavigationProvider adapter={navigation.adapter}>
      {reportException ? (
        <RendererExceptionReporterProvider reportException={reportException}>
          {view}
        </RendererExceptionReporterProvider>
      ) : (
        view
      )}
    </NavigationProvider>
  );
  return navigation;
}

describe("Desktop native document detail adapter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.mounts = 0;
    state.containerError = null;
    state.authStatus = DesktopAuthStatus.Authenticated;
    state.document = createMockDocument({
      slug: "DOC-1",
      title: "Release notes",
      type: DocumentType.Doc,
    });
  });

  it("holds cloud reads while auth loads", () => {
    state.authStatus = DesktopAuthStatus.Loading;
    mount();
    expect(state.container).not.toHaveBeenCalled();
  });

  it("uses the existing sign-in action when signed out", () => {
    state.authStatus = DesktopAuthStatus.SignedOut;
    mount();
    expect(state.container).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(state.beginSignIn).toHaveBeenCalledOnce();
  });

  it.each([
    [DocumentType.Doc, "Shared Document editor"],
    [DocumentType.Prd, "Shared PRD editor"],
    [DocumentType.ImplementationPlan, "Shared Plan editor"],
    [DocumentType.Feature, "Shared Issue editor"],
  ])("mounts the existing shared subtype editor for %s", (type, expected) => {
    state.document = createMockDocument({
      slug: "DOC-1",
      title: "Release notes",
      type,
    });
    const navigation = mount();
    expect(screen.getByText(expected)).toBeTruthy();
    expect(state.container).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "DOC-1" })
    );
    expect(state.publishTitle).toHaveBeenCalledWith(
      "document:DOC-1",
      "DOC-1 Release notes",
      true,
      []
    );
    expect(navigation.getCurrentHref()).toBe(
      "/documents/DOC-1?tab=activity&version=2"
    );
  });

  it("publishes a project document's team and project between Documents and its name", () => {
    state.document = createMockDocument({
      slug: "DOC-1",
      title: "Release notes",
      type: DocumentType.Doc,
      projectId: "p-1",
      project: {
        id: "p-1",
        name: "Q4 launch",
        teams: [{ id: "t-1", name: "Platform" }],
      },
    });
    mount();
    expect(state.publishTitle).toHaveBeenCalledWith(
      "document:DOC-1",
      "DOC-1 Release notes",
      true,
      [
        { label: "Platform", href: "/teams/t-1/projects" },
        { label: "Q4 launch", href: "/teams/t-1/projects/p-1" },
      ]
    );
  });

  it("renders a Template as not found without reporting a crash", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.document = createMockDocument({
      slug: "DOC-1",
      title: "Release notes",
      type: DocumentType.Template,
    });
    const reportException = vi.fn();
    mount(undefined, reportException);
    expect(
      screen.getByRole("heading", { name: "Page not found" })
    ).toBeTruthy();
    expect(screen.queryByText("Shared Document editor")).toBeNull();
    expect(reportException).not.toHaveBeenCalled();
  });

  it("keeps the detail mounted when ?version= changes", () => {
    const navigation = mount("/documents/DOC-1?version=2");

    act(() => navigation.navigate("/documents/DOC-1"));
    act(() => navigation.navigate("/documents/DOC-1?version=1"));

    expect(state.mounts).toBe(1);
  });

  it("returns a deleted document to the native Documents list", () => {
    mount();
    expect(state.hostProps).toHaveBeenCalledWith(
      expect.objectContaining({ deleteRedirectPath: "/documents" })
    );
  });

  it("returns a deleted issue opened at a legacy link to the native Documents list", () => {
    state.document = createMockDocument({
      slug: "ISS-1",
      title: "Release notes",
      type: DocumentType.Feature,
    });
    mount("/issues/ISS-1");
    expect(screen.getByText("Shared Issue editor")).toBeTruthy();
    expect(state.hostProps).toHaveBeenCalledWith(
      expect.objectContaining({ deleteRedirectPath: "/documents" })
    );
  });

  it("renders a missing document in place without reporting a crash", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.containerError = new Error(NOT_FOUND_SIGNAL);
    const reportException = vi.fn();
    mount(undefined, reportException);
    expect(
      screen.getByRole("heading", { name: "Page not found" })
    ).toBeTruthy();
    expect(reportException).not.toHaveBeenCalled();
  });

  it("contains a failed first load to the route, reports it, and retries", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failure = new Error("network down");
    state.containerError = failure;
    const reportException = vi.fn();
    mount(undefined, reportException);
    expect(
      screen.getByRole("heading", { name: "Something went wrong" })
    ).toBeTruthy();
    expect(reportException).toHaveBeenCalledWith(failure, expect.any(String));

    state.containerError = null;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("Shared Document editor")).toBeTruthy();
  });
});
