import { makeQueryClient } from "@repo/app/shared/query/query-client";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryCacheScopeBinding } from "../query-cache-scope-binding";

const authState = vi.hoisted(() => ({
  current: { userId: "user-1", orgId: "org-a" } as {
    userId: string | null;
    orgId: string | null;
  },
}));

vi.mock("@repo/auth/client", () => ({
  useAuth: () => authState.current,
}));

const DOCUMENTS_LIST_KEY = ["documents", "list", { status: "draft" }] as const;
const ORG_A_ROWS = "org-a-rows";
const LOADING = "loading";

let client: ReturnType<typeof makeQueryClient>;

function Probe() {
  const { data, isPending } = useQuery({
    queryKey: DOCUMENTS_LIST_KEY,
    queryFn: () => new Promise<string>(() => undefined),
  });
  return <output>{isPending ? LOADING : data}</output>;
}

function shell() {
  return (
    <QueryClientProvider client={client}>
      <QueryCacheScopeBinding />
      <Probe />
    </QueryClientProvider>
  );
}

function seedOrgARows() {
  render(shell());
  client.setQueryData(DOCUMENTS_LIST_KEY, ORG_A_ROWS);
  cleanup();
}

beforeEach(() => {
  authState.current = { userId: "user-1", orgId: "org-a" };
  client = makeQueryClient();
});

afterEach(() => {
  cleanup();
});

describe("web shell query cache scope binding", () => {
  it("still serves org A's rows to a surface remounting in org A", () => {
    seedOrgARows();

    render(shell());

    expect(screen.getByRole("status")).toHaveTextContent(ORG_A_ROWS);
  });

  it("does not hand org A's rows to a surface mounting for the first time in org B", () => {
    seedOrgARows();

    authState.current = { userId: "user-1", orgId: "org-b" };
    render(shell());

    expect(screen.getByRole("status")).toHaveTextContent(LOADING);
  });

  it("drops org A's rows from a mounted surface the moment the org flips", () => {
    seedOrgARows();
    const { rerender } = render(shell());
    expect(screen.getByRole("status")).toHaveTextContent(ORG_A_ROWS);

    authState.current = { userId: "user-1", orgId: "org-b" };
    rerender(shell());

    expect(screen.getByRole("status")).toHaveTextContent(LOADING);
  });

  it("does not hand a signed-in user's rows to the next account in the tab", () => {
    seedOrgARows();

    authState.current = { userId: "user-2", orgId: "org-a" };
    render(shell());

    expect(screen.getByRole("status")).toHaveTextContent(LOADING);
  });
});
