import type { Query } from "@tanstack/react-query";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { QueryProvider } from "../../lib/query-client";

function queryWithState(status: string, errorUpdatedAt: number): Query {
  return { state: { errorUpdatedAt, status } } as unknown as Query;
}

function resolveFocusPolicy(
  option: unknown,
  query: Query
): boolean | "always" | undefined {
  if (typeof option === "function") {
    return (option as (q: Query) => boolean | "always")(query);
  }
  return option as boolean | "always" | undefined;
}

function FreshnessProbe() {
  const client = useQueryClient();
  const defaults = client.getDefaultOptions().queries;
  const focus = defaults?.refetchOnWindowFocus;
  return (
    <dl>
      <dt>healthy focus</dt>
      <dd data-testid="focus-healthy">
        {String(resolveFocusPolicy(focus, queryWithState("success", 0)))}
      </dd>
      <dt>errored focus</dt>
      <dd data-testid="focus-errored">
        {String(resolveFocusPolicy(focus, queryWithState("error", Date.now())))}
      </dd>
      <dt>reconnect</dt>
      <dd data-testid="reconnect">{String(defaults?.refetchOnReconnect)}</dd>
      <dt>staleTime</dt>
      <dd data-testid="stale-time">{String(defaults?.staleTime)}</dd>
    </dl>
  );
}

describe("web shell QueryProvider freshness wiring", () => {
  it("puts a client that refetches on focus and reconnect on the context", () => {
    render(
      <QueryProvider>
        <FreshnessProbe />
      </QueryProvider>
    );

    expect(screen.getByTestId("focus-healthy")).toHaveTextContent("true");
    expect(screen.getByTestId("reconnect")).toHaveTextContent("true");
    expect(screen.getByTestId("stale-time")).toHaveTextContent("60000");
  });

  it("withholds the focus refetch from a query that just failed", () => {
    render(
      <QueryProvider>
        <FreshnessProbe />
      </QueryProvider>
    );

    expect(screen.getByTestId("focus-errored")).toHaveTextContent("false");
  });

  it("hands the same browser client to every consumer rather than one per mount", () => {
    const seen: QueryClient[] = [];
    function Capture() {
      seen.push(useQueryClient());
      return null;
    }
    const first = render(
      <QueryProvider>
        <Capture />
      </QueryProvider>
    );
    first.unmount();
    render(
      <QueryProvider>
        <Capture />
      </QueryProvider>
    );

    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(seen[1]);
  });
});
