import type { ApiAdapter } from "@repo/app/shared/api/api-adapter";
import { ApiAdapterProvider } from "@repo/app/shared/api/provider";
import type {
  AuthAdapter,
  AuthSnapshot,
} from "@repo/app/shared/auth/auth-adapter";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import {
  useUserContributionHeatmap,
  useUserProfileHeadline,
  useUserProfileMilestones,
  useUserProfileStanding,
} from "@repo/app/users/hooks/use-users";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

const userId = "user-1";
const headlinePath = `/users/${userId}/stats/headline`;
const contributionsPath = `/users/${userId}/contributions`;
const standingPath = `/users/${userId}/standing`;
const milestonesPath = `/users/${userId}/milestones`;

const initialStartDate = "2026-06-01T00:00:00.000Z";
const changedStartDate = "2026-01-01T00:00:00.000Z";

const headlineBody = {
  totalDocuments: 10,
  documentsByType: [],
  totalComments: 5,
  totalPRsLanded: 3,
};

const heatmapBody = { contributionHeatmap: [] };
const standingBody = { streak: { currentDays: 3, bestDays: 9 } };
const milestonesBody = { milestones: [] };

const Endpoint = {
  Headline: "headline",
  Contributions: "contributions",
  Standing: "standing",
  Milestones: "milestones",
  Other: "other",
} as const;
type Endpoint = (typeof Endpoint)[keyof typeof Endpoint];

function classify(url: string): Endpoint {
  const path = new URL(url, "http://api.test").pathname;
  if (path === headlinePath) {
    return Endpoint.Headline;
  }
  if (path === contributionsPath) {
    return Endpoint.Contributions;
  }
  if (path === standingPath) {
    return Endpoint.Standing;
  }
  if (path === milestonesPath) {
    return Endpoint.Milestones;
  }
  return Endpoint.Other;
}

function bodyFor(endpoint: Endpoint): unknown {
  switch (endpoint) {
    case Endpoint.Headline:
      return headlineBody;
    case Endpoint.Contributions:
      return heatmapBody;
    case Endpoint.Standing:
      return standingBody;
    case Endpoint.Milestones:
      return milestonesBody;
    default:
      return {};
  }
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  return input.url;
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify({ success: true, data: body }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const loadedSnapshot: AuthSnapshot = {
  isLoaded: true,
  userId,
  orgId: "org-1",
  getToken: () => Promise.resolve("test-token"),
};

const authAdapter: AuthAdapter = {
  useAuthSnapshot: () => loadedSnapshot,
};

type TransportControls = {
  fetch: typeof fetch;
  counts: () => Record<Endpoint, number>;
  headlineUrls: () => string[];
  failEndpoint: (endpoint: Endpoint) => void;
};

function makeTransport(): TransportControls {
  const calls: Endpoint[] = [];
  const headlineRequests: string[] = [];
  const failing = new Set<Endpoint>();

  const fetchImpl: typeof fetch = (input) => {
    const url = requestUrl(input);
    const endpoint = classify(url);
    calls.push(endpoint);

    if (endpoint === Endpoint.Other) {
      return Promise.reject(
        new Error(`unexpected request to un-classified endpoint: ${url}`)
      );
    }

    if (endpoint === Endpoint.Headline) {
      headlineRequests.push(url);
    }

    if (failing.has(endpoint)) {
      return Promise.resolve(
        new Response(JSON.stringify({ success: false, error: "boom" }), {
          status: 500,
          headers: { "content-type": "application/json" },
        })
      );
    }
    return Promise.resolve(jsonResponse(bodyFor(endpoint)));
  };

  const countOf = (endpoint: Endpoint) =>
    calls.filter((c) => c === endpoint).length;

  return {
    fetch: fetchImpl,
    counts: () => ({
      [Endpoint.Headline]: countOf(Endpoint.Headline),
      [Endpoint.Contributions]: countOf(Endpoint.Contributions),
      [Endpoint.Standing]: countOf(Endpoint.Standing),
      [Endpoint.Milestones]: countOf(Endpoint.Milestones),
      [Endpoint.Other]: countOf(Endpoint.Other),
    }),
    headlineUrls: () => [...headlineRequests],
    failEndpoint: (endpoint) => failing.add(endpoint),
  };
}

function startDateOf(url: string): string | null {
  return new URL(url, "http://api.test").searchParams.get("startDate");
}

function makeWrapper(transport: TransportControls) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const apiAdapter: ApiAdapter = {
    resolveApiOrigin: () => "http://api.test",
    fetch: transport.fetch,
  };
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <AuthAdapterProvider adapter={authAdapter}>
          <ApiAdapterProvider adapter={apiAdapter}>
            {children}
          </ApiAdapterProvider>
        </AuthAdapterProvider>
      </QueryClientProvider>
    );
  };
}

function useProfileHooks() {
  const [startDate, setStartDate] = useState(initialStartDate);
  const headline = useUserProfileHeadline(userId, { startDate });
  const heatmap = useUserContributionHeatmap(userId);
  const standing = useUserProfileStanding(userId);
  const milestones = useUserProfileMilestones(userId);
  return { headline, heatmap, standing, milestones, setStartDate };
}

describe("profile stats hooks split (FEA-4123)", () => {
  it("re-fetches ONLY the headline query on a range change, carrying the new startDate, never the fixed-window contribution read", async () => {
    const transport = makeTransport();
    const { result } = renderHook(() => useProfileHooks(), {
      wrapper: makeWrapper(transport),
    });

    await waitFor(() => {
      expect(result.current.headline.data).toBeDefined();
      expect(result.current.heatmap.data).toBeDefined();
    });
    expect(transport.counts()).toMatchObject({
      [Endpoint.Headline]: 1,
      [Endpoint.Contributions]: 1,
    });
    expect(transport.headlineUrls().map(startDateOf)).toEqual([
      initialStartDate,
    ]);

    act(() => {
      result.current.setStartDate(changedStartDate);
    });

    await waitFor(() => {
      expect(transport.counts()[Endpoint.Headline]).toBe(2);
    });
    expect(transport.headlineUrls().map(startDateOf)).toEqual([
      initialStartDate,
      changedStartDate,
    ]);
    expect(transport.counts()[Endpoint.Contributions]).toBe(1);
    expect(transport.counts()[Endpoint.Other]).toBe(0);
  });

  it("still resolves the headline query when the fixed-window contribution read fails (widget independence)", async () => {
    const transport = makeTransport();
    transport.failEndpoint(Endpoint.Contributions);

    const { result } = renderHook(() => useProfileHooks(), {
      wrapper: makeWrapper(transport),
    });

    await waitFor(() => {
      expect(result.current.headline.data).toMatchObject({
        totalDocuments: 10,
      });
      expect(result.current.heatmap.isError).toBe(true);
    });
    expect(result.current.headline.isError).toBe(false);
  });

  it("still resolves the contribution query when the ranged headline read fails (inverse independence)", async () => {
    const transport = makeTransport();
    transport.failEndpoint(Endpoint.Headline);

    const { result } = renderHook(() => useProfileHooks(), {
      wrapper: makeWrapper(transport),
    });

    await waitFor(() => {
      expect(result.current.heatmap.data).toMatchObject({
        contributionHeatmap: [],
      });
      expect(result.current.headline.isError).toBe(true);
    });
    expect(result.current.heatmap.isError).toBe(false);
  });

  it("loads the standing and milestones widgets on mount alongside the others (FEA-4108)", async () => {
    const transport = makeTransport();
    const { result } = renderHook(() => useProfileHooks(), {
      wrapper: makeWrapper(transport),
    });

    await waitFor(() => {
      expect(result.current.standing.data).toMatchObject({
        streak: { currentDays: 3, bestDays: 9 },
      });
      expect(result.current.milestones.data).toMatchObject({
        milestones: [],
      });
    });
    expect(transport.counts()[Endpoint.Standing]).toBe(1);
    expect(transport.counts()[Endpoint.Milestones]).toBe(1);
    expect(transport.counts()[Endpoint.Other]).toBe(0);
  });

  it("isolates a failing standing read from milestones, headline, and contributions (FEA-4108 widget independence)", async () => {
    const transport = makeTransport();
    transport.failEndpoint(Endpoint.Standing);

    const { result } = renderHook(() => useProfileHooks(), {
      wrapper: makeWrapper(transport),
    });

    await waitFor(() => {
      expect(result.current.standing.isError).toBe(true);
      expect(result.current.milestones.data).toMatchObject({
        milestones: [],
      });
      expect(result.current.headline.data).toMatchObject({
        totalDocuments: 10,
      });
      expect(result.current.heatmap.data).toMatchObject({
        contributionHeatmap: [],
      });
    });
    expect(result.current.milestones.isError).toBe(false);
    expect(result.current.headline.isError).toBe(false);
    expect(result.current.heatmap.isError).toBe(false);
  });

  it("isolates a failing milestones read from the other three widgets (FEA-4108 widget independence)", async () => {
    const transport = makeTransport();
    transport.failEndpoint(Endpoint.Milestones);

    const { result } = renderHook(() => useProfileHooks(), {
      wrapper: makeWrapper(transport),
    });

    await waitFor(() => {
      expect(result.current.milestones.isError).toBe(true);
      expect(result.current.standing.data).toMatchObject({
        streak: { currentDays: 3, bestDays: 9 },
      });
      expect(result.current.headline.data).toMatchObject({
        totalDocuments: 10,
      });
    });
    expect(result.current.standing.isError).toBe(false);
    expect(result.current.headline.isError).toBe(false);
  });
});
