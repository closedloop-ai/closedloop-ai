// @vitest-environment jsdom
import {
  type DocsHelpHostFixture,
  HELP_BOTH_HOST_CONTRACT,
} from "@repo/app/help/__tests__/help-both-host-contract";
import {
  DOCS_HELP_NAV_PATH,
  DOCS_HELP_PAGE_PATH,
  DOCS_HELP_SEARCH_PATH,
} from "@repo/app/help/lib/web-help-contract";
import {
  runBothHostContract,
  WEB_HOST,
} from "@repo/app/shared/testing/both-host-render-contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { vi } from "vitest";
import { WebHelpSurfaceHost } from "../components/help-surface-host";

const HTTP_NOT_FOUND = 404;
const HTTP_UNAVAILABLE = 503;

class ResizeObserverStub {
  observe() {
    return;
  }
  unobserve() {
    return;
  }
  disconnect() {
    return;
  }
}
globalThis.ResizeObserver ??=
  ResizeObserverStub as unknown as typeof ResizeObserver;

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status: 200,
  });
}

function installTransport(fixture: DocsHelpHostFixture): void {
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith(DOCS_HELP_SEARCH_PATH)) {
      return fixture.searchRejects === true
        ? Promise.resolve(new Response("nope", { status: HTTP_UNAVAILABLE }))
        : Promise.resolve(jsonResponse({ hits: [] }));
    }
    if (url.startsWith(DOCS_HELP_PAGE_PATH)) {
      if (fixture.pageRejects === true) {
        return Promise.resolve(
          new Response("nope", { status: HTTP_UNAVAILABLE })
        );
      }
      const result = fixture.page as { kind?: string; page?: unknown } | null;
      if (result?.kind === "missing") {
        return Promise.resolve(
          new Response("gone", { status: HTTP_NOT_FOUND })
        );
      }
      return Promise.resolve(jsonResponse({ page: result?.page ?? result }));
    }
    if (url.startsWith(DOCS_HELP_NAV_PATH)) {
      return fixture.available
        ? Promise.resolve(jsonResponse({ navGroups: fixture.navGroups }))
        : Promise.resolve(new Response("nope", { status: HTTP_UNAVAILABLE }));
    }
    return Promise.reject(new Error(`unexpected read: ${url}`));
  });
}

runBothHostContract<DocsHelpHostFixture>({
  contract: HELP_BOTH_HOST_CONTRACT,
  host: WEB_HOST,
  mount: (fixture) => {
    cleanup();
    vi.unstubAllGlobals();
    installTransport(fixture);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <WebHelpSurfaceHost docsSiteUrl="https://closedloop.ai/docs" />
      </QueryClientProvider>
    );
  },
});
