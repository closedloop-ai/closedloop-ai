import type { DocumentDetail } from "@repo/api/src/types/document";
import { DocumentType } from "@repo/api/src/types/document";
import { documentKeys } from "@repo/app/documents/hooks/document-keys";
import { useDocumentBySlug } from "@repo/app/documents/hooks/use-documents";
import { ApiError } from "@repo/app/shared/api/api-error";
import {
  API_NO_RESPONSE_STATUS,
  API_TIMEOUT_ERROR_CODE,
} from "@repo/app/shared/api/api-timeout";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  ErrorBoundary,
  type ErrorComponent,
} from "next/dist/client/components/error-boundary";
import { HTTPAccessFallbackBoundary } from "next/dist/client/components/http-access-fallback/error-boundary";
import type { ComponentType, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RumErrorSource } from "@/lib/datadog-rum/error-source";
import { reportNextjsError } from "@/lib/datadog-rum/report-error";
import AuthenticatedErrorBoundary from "../../../error";
import { DocumentEditorContainer } from "../../documents/[slug]/document-editor-container";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get }),
}));

const route = await vi.hoisted(async () => {
  const { createNextRouterHistory } = await import(
    "@/__tests__/helpers/next-router-history"
  );
  return createNextRouterHistory("/acme/documents/ISS-11901");
});
vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  const { nextNavigationModuleFor } = await import(
    "@/__tests__/helpers/next-router-history"
  );
  return { ...actual, ...nextNavigationModuleFor(route) };
});

vi.mock("@/lib/datadog-rum/report-error", () => ({
  reportNextjsError: vi.fn(),
}));

vi.mock("../../documents/[slug]/document-editor", () => ({
  DocumentEditor: (props: EditorLeafProps) => <EditorLeaf {...props} />,
}));

const SLUG = "ISS-11901";

const DOCUMENT = {
  id: "doc-1",
  slug: SLUG,
  type: DocumentType.Feature,
  latestVersion: 4,
  version: { version: 4, content: "body" },
} as unknown as DocumentDetail;

const ROUTES: ReadonlyArray<{
  route: string;
  Container: ComponentType<{ slug: string }>;
}> = [{ route: "documents", Container: DocumentEditorContainer }];

const NON_404_FAILURES: ReadonlyArray<{ kind: string; error: ApiError }> = [
  {
    kind: "network",
    error: new ApiError("Failed to fetch", API_NO_RESPONSE_STATUS),
  },
  {
    kind: "timeout",
    error: new ApiError("Request timed out", API_NO_RESPONSE_STATUS, {
      code: API_TIMEOUT_ERROR_CODE,
    }),
  },
  { kind: "5xx", error: new ApiError("Internal Server Error", 500) },
  { kind: "401", error: new ApiError("Unauthorized", 401) },
];

afterEach(() => {
  route.reset(DOCUMENT_HREF);
  vi.clearAllMocks();
});

describe("VersionedDocumentEditorContainer query failures (ISS-12080)", () => {
  it.each(ROUTES)(
    "/$route keeps the loaded artifact when a background refetch fails",
    async ({ Container }) => {
      get
        .mockResolvedValueOnce(DOCUMENT)
        .mockRejectedValueOnce(
          new ApiError("Failed to fetch", API_NO_RESPONSE_STATUS)
        );
      const queryClient = renderRoute(
        <Container slug={SLUG} />,
        <QueryProbe />
      );
      expect(await screen.findByTestId("artifact-editor")).toBeInTheDocument();

      await act(() => queryClient.refetchQueries());
      await screen.findByTestId("query-error-delivered");

      expect(queryClient.getQueryState(documentKeys.bySlug(SLUG))).toEqual(
        expect.objectContaining({ status: "error", data: DOCUMENT })
      );
      expect(screen.getByTestId("artifact-editor")).toBeInTheDocument();
      expect(notFoundHeading()).not.toBeInTheDocument();
    }
  );

  it.each(NON_404_FAILURES)(
    "keeps the loaded artifact when a background refetch fails with $kind",
    async ({ error }) => {
      get.mockResolvedValueOnce(DOCUMENT).mockRejectedValueOnce(error);
      const queryClient = renderRoute(
        <DocumentEditorContainer slug={SLUG} />,
        <QueryProbe />
      );
      await screen.findByTestId("artifact-editor");

      await act(() => queryClient.refetchQueries());
      await screen.findByTestId("query-error-delivered");

      expect(screen.getByTestId("artifact-editor")).toBeInTheDocument();
      expect(notFoundHeading()).not.toBeInTheDocument();
    }
  );

  it("renders the not-found screen when a background refetch answers 404", async () => {
    get
      .mockResolvedValueOnce(DOCUMENT)
      .mockRejectedValueOnce(new ApiError("Not Found", 404));
    const queryClient = renderRoute(<DocumentEditorContainer slug={SLUG} />);
    await screen.findByTestId("artifact-editor");

    await act(() => queryClient.refetchQueries());

    expect(await findNotFoundHeading()).toBeVisible();
    expect(screen.queryByTestId("artifact-editor")).not.toBeInTheDocument();
    expect(reportNextjsError).not.toHaveBeenCalled();
  });

  it("renders the not-found screen for a first-load API 404", async () => {
    get.mockRejectedValueOnce(new ApiError("Not Found", 404));
    renderRoute(<DocumentEditorContainer slug={SLUG} />);

    expect(await findNotFoundHeading()).toBeVisible();
    expect(reportNextjsError).not.toHaveBeenCalled();
  });

  it("renders the not-found screen for a first-load 404 of a version that does not exist", async () => {
    get.mockRejectedValueOnce(new ApiError("Not Found", 404));
    route.reset(`${DOCUMENT_HREF}?version=99`);
    renderRoute(<DocumentEditorContainer slug={SLUG} />);

    expect(await findNotFoundHeading()).toBeVisible();
    expect(get.mock.calls).toEqual([[`${BY_SLUG_PATH}?version=99`]]);
  });

  it.each(NON_404_FAILURES)(
    "sends a first-load $kind failure to the error screen, not not-found, and reports it",
    async ({ error }) => {
      get.mockRejectedValueOnce(error);
      renderRoute(<DocumentEditorContainer slug={SLUG} />);

      expect(
        await screen.findByRole("heading", { name: "Something went wrong" })
      ).toBeVisible();
      expect(notFoundHeading()).not.toBeInTheDocument();
      expect(reportNextjsError).toHaveBeenCalledWith(error, {
        source: RumErrorSource.NextjsErrorBoundary,
      });
    }
  );

  it("restores the artifact when Try again refetches after a first-load failure", async () => {
    get
      .mockRejectedValueOnce(
        new ApiError("Failed to fetch", API_NO_RESPONSE_STATUS)
      )
      .mockResolvedValueOnce(DOCUMENT);
    renderRoute(<DocumentEditorContainer slug={SLUG} />);
    await screen.findByRole("heading", { name: "Something went wrong" });

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByTestId("artifact-editor")).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
  });
});

describe("VersionedDocumentEditorContainer version switch (ISS-12080)", () => {
  it("keeps the displayed version when the picked version fails to load", async () => {
    get.mockImplementation((path: string) =>
      path === `${BY_SLUG_PATH}?version=2`
        ? Promise.reject(new ApiError("Internal Server Error", 500))
        : Promise.resolve(DOCUMENT)
    );
    const queryClient = renderRoute(
      <DocumentEditorContainer slug={SLUG} />,
      <QueryProbe version={2} />
    );
    await screen.findByTestId("artifact-editor");

    await userEvent.click(screen.getByRole("button", { name: "v2" }));
    await screen.findByTestId("query-error-delivered");

    expect(screen.getByTestId("artifact-editor")).toHaveAttribute(
      "data-version",
      "4"
    );
    expect(
      screen.queryByRole("heading", { name: "Something went wrong" })
    ).not.toBeInTheDocument();

    get.mockClear();
    await act(() => queryClient.refetchQueries({ type: "active" }));
    expect(get.mock.calls).toEqual([[BY_SLUG_PATH]]);
    expect(route.getEntries()).toEqual([DOCUMENT_HREF]);
  });

  it("keeps the displayed version when the picked version answers 404", async () => {
    get.mockImplementation((path: string) =>
      path === `${BY_SLUG_PATH}?version=2`
        ? Promise.reject(new ApiError("Not Found", 404))
        : Promise.resolve(DOCUMENT)
    );
    renderRoute(
      <DocumentEditorContainer slug={SLUG} />,
      <QueryProbe version={2} />
    );
    await screen.findByTestId("artifact-editor");

    await userEvent.click(screen.getByRole("button", { name: "v2" }));
    await screen.findByTestId("query-error-delivered");

    expect(screen.getByTestId("artifact-editor")).toHaveAttribute(
      "data-version",
      "4"
    );
    expect(notFoundHeading()).not.toBeInTheDocument();
    expect(route.getEntries()).toEqual([DOCUMENT_HREF]);
  });

  it("shows the last picked version when an earlier pick resolves after it", async () => {
    let resolveVersion2: (document: DocumentDetail) => void = () => undefined;
    get.mockImplementation((path: string) => {
      if (path === `${BY_SLUG_PATH}?version=2`) {
        return new Promise((resolve) => {
          resolveVersion2 = resolve;
        });
      }
      if (path === `${BY_SLUG_PATH}?version=3`) {
        return Promise.resolve(documentAtVersion(3));
      }
      return Promise.resolve(DOCUMENT);
    });
    renderRoute(
      <DocumentEditorContainer slug={SLUG} />,
      <QueryProbe version={2} />
    );
    await screen.findByTestId("artifact-editor");

    await userEvent.click(screen.getByRole("button", { name: "v2" }));
    await userEvent.click(screen.getByRole("button", { name: "v3" }));
    await waitFor(() =>
      expect(screen.getByTestId("artifact-editor")).toHaveAttribute(
        "data-version",
        "3"
      )
    );

    act(() => resolveVersion2(documentAtVersion(2)));
    await screen.findByTestId("query-data-delivered");

    expect(screen.getByTestId("artifact-editor")).toHaveAttribute(
      "data-version",
      "3"
    );
    expect(route.getEntries()).toEqual([
      DOCUMENT_HREF,
      `${DOCUMENT_HREF}?version=3`,
    ]);
  });
});

describe("VersionedDocumentEditorContainer version URL (ISS-12861)", () => {
  it("drops the param when the latest version is picked, and seeds the latest entry", async () => {
    get.mockImplementation(serveVersions);
    route.reset(`${DOCUMENT_HREF}?version=2`);
    const queryClient = renderRoute(<DocumentEditorContainer slug={SLUG} />);
    await waitFor(() => expect(displayedVersion()).toBe("2"));

    await userEvent.click(screen.getByRole("button", { name: "v4" }));

    await waitFor(() => expect(displayedVersion()).toBe("4"));
    expect(route.getEntries()).toEqual([
      `${DOCUMENT_HREF}?version=2`,
      DOCUMENT_HREF,
    ]);
    expect(
      queryClient.getQueryData<DocumentDetail>(documentKeys.bySlug(SLUG))
        ?.version.version
    ).toBe(4);
  });

  it("advances to a newly published latest version without a history entry", async () => {
    const published = {
      ...DOCUMENT,
      latestVersion: 5,
      version: { ...DOCUMENT.version, version: 5 },
    };
    get.mockImplementation((path: string) =>
      path === `${BY_SLUG_PATH}?version=5`
        ? Promise.resolve(published)
        : Promise.resolve(DOCUMENT)
    );
    renderRoute(<DocumentEditorContainer slug={SLUG} />);
    await screen.findByTestId("artifact-editor");

    await userEvent.click(screen.getByRole("button", { name: "v5" }));

    await waitFor(() => expect(displayedVersion()).toBe("5"));
    expect(route.getEntries()).toEqual([DOCUMENT_HREF]);
  });

  it("keeps a version cached before a publish as an older version, not the latest", async () => {
    let latest = 4;
    get.mockImplementation((path: string) => {
      const version = new URL(path, "http://test").searchParams.get("version");
      return Promise.resolve({
        ...DOCUMENT,
        latestVersion: latest,
        version: { ...DOCUMENT.version, version: Number(version ?? latest) },
      });
    });
    const queryClient = renderRoute(<DocumentEditorContainer slug={SLUG} />);
    await screen.findByTestId("artifact-editor");
    await userEvent.click(screen.getByRole("button", { name: "v2" }));
    await waitFor(() => expect(displayedVersion()).toBe("2"));
    await userEvent.click(screen.getByRole("button", { name: "v4" }));
    await waitFor(() => expect(route.getHref()).toBe(DOCUMENT_HREF));

    latest = 5;
    await act(() =>
      queryClient.invalidateQueries({ queryKey: documentKeys.bySlug(SLUG) })
    );
    await waitFor(() => expect(displayedVersion()).toBe("5"));
    await userEvent.click(screen.getByRole("button", { name: "v4" }));

    await waitFor(() =>
      expect(route.getHref()).toBe(`${DOCUMENT_HREF}?version=4`)
    );
    expect(displayedVersion()).toBe("4");
    expect(
      queryClient.getQueryData<DocumentDetail>(documentKeys.bySlug(SLUG))
        ?.version.version
    ).toBe(5);
  });

  it("restores the previous version on back and forward", async () => {
    get.mockImplementation(serveVersions);
    renderRoute(<DocumentEditorContainer slug={SLUG} />);
    await screen.findByTestId("artifact-editor");
    await userEvent.click(screen.getByRole("button", { name: "v2" }));
    await waitFor(() => expect(displayedVersion()).toBe("2"));
    await userEvent.click(screen.getByRole("button", { name: "v3" }));
    await waitFor(() => expect(displayedVersion()).toBe("3"));

    act(() => route.actions.back());
    expect(displayedVersion()).toBe("2");

    act(() => route.actions.back());
    expect(displayedVersion()).toBe("4");
    expect(route.getHref()).toBe(DOCUMENT_HREF);

    act(() => route.actions.forward());
    expect(displayedVersion()).toBe("2");
  });

  it("adds no entry when a pick resolves after the page unmounts", async () => {
    let resolveVersion2: (document: DocumentDetail) => void = () => undefined;
    get.mockImplementation((path: string) =>
      path === `${BY_SLUG_PATH}?version=2`
        ? new Promise((resolve) => {
            resolveVersion2 = resolve;
          })
        : Promise.resolve(DOCUMENT)
    );
    const queryClient = renderRoute(<DocumentEditorContainer slug={SLUG} />);
    await screen.findByTestId("artifact-editor");
    await userEvent.click(screen.getByRole("button", { name: "v2" }));

    cleanup();
    resolveVersion2(documentAtVersion(2));
    await waitFor(() =>
      expect(
        queryClient.getQueryState([...documentKeys.bySlug(SLUG), 2])?.status
      ).toBe("success")
    );

    expect(route.getEntries()).toEqual([DOCUMENT_HREF]);
  });

  it("adds no entry when a pick resolves after back moved to another version", async () => {
    let resolveVersion3: (document: DocumentDetail) => void = () => undefined;
    get.mockImplementation((path: string) => {
      if (path === `${BY_SLUG_PATH}?version=3`) {
        return new Promise((resolve) => {
          resolveVersion3 = resolve;
        });
      }
      return serveVersions(path);
    });
    renderRoute(
      <DocumentEditorContainer slug={SLUG} />,
      <QueryProbe version={3} />
    );
    await screen.findByTestId("artifact-editor");
    await userEvent.click(screen.getByRole("button", { name: "v2" }));
    await waitFor(() => expect(displayedVersion()).toBe("2"));
    await userEvent.click(screen.getByRole("button", { name: "v3" }));

    act(() => route.actions.back());
    expect(displayedVersion()).toBe("4");
    act(() => resolveVersion3(documentAtVersion(3)));
    await screen.findByTestId("query-data-delivered");

    expect(route.getEntries()).toEqual([
      DOCUMENT_HREF,
      `${DOCUMENT_HREF}?version=2`,
    ]);
    expect(route.getHref()).toBe(DOCUMENT_HREF);
  });
});

describe("VersionedDocumentEditorContainer version picks on a lagging router (ISS-12861)", () => {
  it("switches to a version picked while the router still commits the previous pick", async () => {
    let resolveVersion3: (document: DocumentDetail) => void = () => undefined;
    get.mockImplementation((path: string) =>
      path === `${BY_SLUG_PATH}?version=3`
        ? new Promise((resolve) => {
            resolveVersion3 = resolve;
          })
        : serveVersions(path)
    );
    const queryClient = renderRoute(
      <DocumentEditorContainer slug={SLUG} />,
      <QueryProbe version={3} />
    );
    await screen.findByTestId("artifact-editor");
    queryClient.setQueryData(
      [...documentKeys.bySlug(SLUG), 2],
      documentAtVersion(2)
    );

    route.delayPush();
    await userEvent.click(screen.getByRole("button", { name: "v2" }));
    await waitFor(() =>
      expect(route.getPendingHref()).toBe(`${DOCUMENT_HREF}?version=2`)
    );
    await userEvent.click(screen.getByRole("button", { name: "v3" }));
    act(() => route.actions.push(`${DOCUMENT_HREF}?version=2`));
    expect(displayedVersion()).toBe("2");
    act(() => resolveVersion3(documentAtVersion(3)));
    await screen.findByTestId("query-data-delivered");

    expect(displayedVersion()).toBe("3");
    expect(route.getHref()).toBe(`${DOCUMENT_HREF}?version=3`);
  });

  it("drops the param when the displayed version, named in the URL, is picked as the latest", async () => {
    get.mockImplementation(serveVersions);
    route.reset(`${DOCUMENT_HREF}?version=4`);
    renderRoute(<DocumentEditorContainer slug={SLUG} />);
    await waitFor(() => expect(displayedVersion()).toBe("4"));

    await userEvent.click(screen.getByRole("button", { name: "v4" }));

    await waitFor(() => expect(route.getHref()).toBe(DOCUMENT_HREF));
    expect(route.getEntries()).toEqual([
      `${DOCUMENT_HREF}?version=4`,
      DOCUMENT_HREF,
    ]);
  });

  it("keeps a pick pinned when a publish while it loaded made it no longer the latest", async () => {
    let latest = 4;
    let resolveVersion4: (document: DocumentDetail) => void = () => undefined;
    get.mockImplementation((path: string) => {
      const version = new URL(path, "http://test").searchParams.get("version");
      if (version === "4") {
        return new Promise((resolve) => {
          resolveVersion4 = resolve;
        });
      }
      return Promise.resolve({
        ...DOCUMENT,
        latestVersion: latest,
        version: { ...DOCUMENT.version, version: Number(version ?? latest) },
      });
    });
    route.reset(`${DOCUMENT_HREF}?version=2`);
    const queryClient = renderRoute(
      <DocumentEditorContainer slug={SLUG} />,
      <QueryProbe version={4} />
    );
    await waitFor(() => expect(displayedVersion()).toBe("2"));
    await userEvent.click(screen.getByRole("button", { name: "v4" }));

    latest = 5;
    await act(() =>
      queryClient.invalidateQueries({ queryKey: documentKeys.bySlug(SLUG) })
    );
    act(() => resolveVersion4(documentAtVersion(4)));
    await screen.findByTestId("query-data-delivered");

    expect(route.getHref()).toBe(`${DOCUMENT_HREF}?version=4`);
    expect(queryClient.getQueryData(documentKeys.bySlug(SLUG))).toBeUndefined();
  });

  it("refetches the latest when the picked latest version was cached past its stale time", async () => {
    get.mockImplementation(serveVersions);
    route.reset(`${DOCUMENT_HREF}?version=2`);
    const queryClient = renderRoute(
      <DocumentEditorContainer slug={SLUG} />,
      undefined,
      STALE_TIME_MS
    );
    await waitFor(() => expect(displayedVersion()).toBe("2"));
    queryClient.setQueryData([...documentKeys.bySlug(SLUG), 4], DOCUMENT, {
      updatedAt: Date.now() - 2 * STALE_TIME_MS,
    });
    get.mockClear();

    await userEvent.click(screen.getByRole("button", { name: "v4" }));

    await waitFor(() => expect(get.mock.calls).toEqual([[BY_SLUG_PATH]]));
  });

  it("refetches the latest when the picked latest version was invalidated in cache", async () => {
    get.mockImplementation(serveVersions);
    route.reset(`${DOCUMENT_HREF}?version=2`);
    const queryClient = renderRoute(
      <DocumentEditorContainer slug={SLUG} />,
      undefined,
      STALE_TIME_MS
    );
    await waitFor(() => expect(displayedVersion()).toBe("2"));
    queryClient.setQueryData([...documentKeys.bySlug(SLUG), 4], DOCUMENT);
    await queryClient.invalidateQueries({
      queryKey: [...documentKeys.bySlug(SLUG), 4],
      refetchType: "none",
    });
    get.mockClear();

    await userEvent.click(screen.getByRole("button", { name: "v4" }));

    await waitFor(() => expect(get.mock.calls).toEqual([[BY_SLUG_PATH]]));
  });
});

describe("VersionedDocumentEditorContainer failures across version changes (ISS-12861)", () => {
  it("leaves a missing version's not-found screen when ?version= changes", async () => {
    get.mockImplementation((path: string) =>
      path === `${BY_SLUG_PATH}?version=99`
        ? Promise.reject(new ApiError("Not Found", 404))
        : serveVersions(path)
    );
    route.reset(`${DOCUMENT_HREF}?version=99`);
    renderRoute(<DocumentEditorContainer slug={SLUG} />);
    await findNotFoundHeading();

    act(() => route.actions.push(DOCUMENT_HREF));

    await waitFor(() => expect(displayedVersion()).toBe("4"));
    expect(notFoundHeading()).not.toBeInTheDocument();
  });

  it("leaves a failed version's error screen when back moves to another version", async () => {
    const failure = new ApiError("Internal Server Error", 500);
    get.mockImplementation((path: string) =>
      path === `${BY_SLUG_PATH}?version=2`
        ? Promise.reject(failure)
        : serveVersions(path)
    );
    route.reset(DOCUMENT_HREF);
    act(() => route.actions.push(`${DOCUMENT_HREF}?version=2`));
    renderRoute(<DocumentEditorContainer slug={SLUG} />);
    await screen.findByRole("heading", { name: "Something went wrong" });

    act(() => route.actions.back());

    await waitFor(() => expect(displayedVersion()).toBe("4"));
    expect(reportNextjsError).toHaveBeenCalledWith(failure, {
      source: RumErrorSource.NextjsErrorBoundary,
    });
  });
});

const BY_SLUG_PATH = `/documents/by-slug/${SLUG}`;

const DOCUMENT_HREF = `/acme/documents/${SLUG}`;

const STALE_TIME_MS = 60_000;

const NOT_FOUND_HEADING = "Page not found";

function notFoundHeading() {
  return screen.queryByRole("heading", { name: NOT_FOUND_HEADING });
}

function findNotFoundHeading() {
  return screen.findByRole("heading", { name: NOT_FOUND_HEADING });
}

function serveVersions(path: string): Promise<DocumentDetail> {
  const version = new URL(path, "http://test").searchParams.get("version");
  return Promise.resolve(
    version ? documentAtVersion(Number(version)) : DOCUMENT
  );
}

function displayedVersion() {
  return screen.getByTestId("artifact-editor").getAttribute("data-version");
}

type EditorLeafProps = {
  currentVersion: number;
  document: DocumentDetail;
  onVersionChange: (version: number) => void;
};

function EditorLeaf({
  currentVersion,
  document,
  onVersionChange,
}: EditorLeafProps) {
  return (
    <div
      data-doc-id={document.id}
      data-testid="artifact-editor"
      data-version={currentVersion}
    >
      {[2, 3, 4, 5].map((version) => (
        <button
          key={version}
          onClick={() => onVersionChange(version)}
          type="button"
        >
          v{version}
        </button>
      ))}
    </div>
  );
}

function documentAtVersion(version: number): DocumentDetail {
  return { ...DOCUMENT, version: { ...DOCUMENT.version, version } };
}

function QueryProbe({ version }: { version?: number }) {
  const { data, error } = useDocumentBySlug(SLUG, version, { enabled: false });
  if (error) {
    return <div data-testid="query-error-delivered" />;
  }
  return data ? <div data-testid="query-data-delivered" /> : null;
}

const authenticatedErrorComponent: ErrorComponent = AuthenticatedErrorBoundary;

function renderRoute(
  ui: ReactNode,
  outsideBoundaries?: ReactNode,
  staleTime = 0
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      {outsideBoundaries}
      <ErrorBoundary errorComponent={authenticatedErrorComponent}>
        <HTTPAccessFallbackBoundary
          notFound={<div data-testid="not-found-boundary" />}
        >
          {ui}
        </HTTPAccessFallbackBoundary>
      </ErrorBoundary>
    </QueryClientProvider>
  );
  return queryClient;
}
