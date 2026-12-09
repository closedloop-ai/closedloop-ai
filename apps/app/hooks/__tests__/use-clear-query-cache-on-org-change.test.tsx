import { teamKeys } from "@repo/app/teams/hooks/use-teams";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { useClearQueryCacheOnOrgChange } from "../use-clear-query-cache-on-org-change";

const TEAMS_LIST_KEY = teamKeys.lists();
const ORG_A_TEAMS = [{ id: "team-in-org-a", name: "Org A team" }];

function Probe({ orgId }: { orgId: string | undefined }) {
  useClearQueryCacheOnOrgChange(orgId);
  return null;
}

function mountProbe(queryClient: QueryClient, orgId: string | undefined) {
  return render(
    <QueryClientProvider client={queryClient}>
      <Probe orgId={orgId} />
    </QueryClientProvider>
  );
}

describe("useClearQueryCacheOnOrgChange", () => {
  afterEach(cleanup);

  test("drops the previous org's cached data when the org changes across an unmount", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(TEAMS_LIST_KEY, ORG_A_TEAMS);

    const orgA = mountProbe(queryClient, "org-a");
    expect(queryClient.getQueryData(TEAMS_LIST_KEY)).toEqual(ORG_A_TEAMS);

    orgA.unmount();
    mountProbe(queryClient, "org-b");

    expect(queryClient.getQueryData(TEAMS_LIST_KEY)).toBeUndefined();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  test("clears on sign-out, before releasing the cache's org marker", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(TEAMS_LIST_KEY, ORG_A_TEAMS);

    const signedIn = mountProbe(queryClient, "org-a");
    signedIn.unmount();
    mountProbe(queryClient, undefined);

    expect(queryClient.getQueryData(TEAMS_LIST_KEY)).toBeUndefined();
  });

  test("keeps cached data while the active org is still unresolved", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(TEAMS_LIST_KEY, ORG_A_TEAMS);

    const loading = mountProbe(queryClient, undefined);
    loading.unmount();
    mountProbe(queryClient, "org-a");

    expect(queryClient.getQueryData(TEAMS_LIST_KEY)).toEqual(ORG_A_TEAMS);
  });

  test("clears the entries a shell query cached while Clerk was between orgs", () => {
    const queryClient = new QueryClient();

    mountProbe(queryClient, "org-a").unmount();

    mountProbe(queryClient, undefined).unmount();
    queryClient.setQueryData(TEAMS_LIST_KEY, ORG_A_TEAMS);

    mountProbe(queryClient, "org-b");

    expect(queryClient.getQueryData(TEAMS_LIST_KEY)).toBeUndefined();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  test("clears mid-switch entries even when the original org comes back", () => {
    const queryClient = new QueryClient();

    mountProbe(queryClient, "org-a").unmount();
    mountProbe(queryClient, undefined).unmount();
    queryClient.setQueryData(TEAMS_LIST_KEY, ORG_A_TEAMS);

    mountProbe(queryClient, "org-a");

    expect(queryClient.getQueryData(TEAMS_LIST_KEY)).toBeUndefined();
  });

  test("keeps cached data when the same org remounts", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(TEAMS_LIST_KEY, ORG_A_TEAMS);

    const first = mountProbe(queryClient, "org-a");
    first.unmount();
    mountProbe(queryClient, "org-a");

    expect(queryClient.getQueryData(TEAMS_LIST_KEY)).toEqual(ORG_A_TEAMS);
  });
});
