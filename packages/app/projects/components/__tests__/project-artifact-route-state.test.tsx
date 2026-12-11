import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthAdapterProvider } from "../../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../../shared/auth/static-auth-adapter";
import {
  GenericArtifactKind,
  GenericArtifactStatus,
} from "../../../shared/components/generic-artifact-surface/generic-artifact-status";
import { useGenericArtifactListController } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-shell-controller";
import type { GenericArtifact } from "../../../shared/components/generic-artifact-surface/preview/fixtures";
import { FeatureFlagAdapterProvider } from "../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../shared/feature-flags/static-feature-flag-adapter";
import { PageUrlNavigation } from "../../../shared/test-fixtures/page-url-navigation";
import { projectArtifactRememberedView } from "../../lib/project-artifact-remembered-view";

const root: GenericArtifact = {
  id: "root",
  slug: "PRD-1",
  title: "Parent",
  summary: "",
  kind: GenericArtifactKind.Document,
  status: GenericArtifactStatus.Draft,
  owner: "",
  ownerInitials: "",
  collaborators: [],
  repository: null,
  project: "Project",
  tags: [],
  currentVersion: "1",
  updated: "now",
  updatedAgoMinutes: 0,
  createdAgoDays: 0,
  aiSpend: 0,
  timeToReadyMinutes: 0,
  outcomeScore: 0,
  activityCount: 0,
  relationshipCount: 0,
};
const child: GenericArtifact = {
  ...root,
  id: "child",
  slug: "ISS-1",
  title: "Matching child",
  kind: GenericArtifactKind.Issue,
  parentArtifactId: root.id,
};
const onOpenArtifact = vi.fn();

beforeEach(() => {
  globalThis.localStorage.clear();
  globalThis.window.history.replaceState({}, "", "/");
});
describe("Project artifact shared route and hierarchy state", () => {
  it("restores adapter queries without touching the shell URL directly", async () => {
    const { navigation, result } = renderAtProjectRoute(
      "columns=owner%2Cstatus&group=none&layout=board&range=7d",
      {
        hasDateDimension: false,
        defaultGroupBy: "status",
        defaultVisibleColumnIds: ["owner", "status"],
      }
    );
    await waitFor(() => expect(result.current.layout).toBe("board"));
    expect(result.current.groupBy).toBe("none");
    expect(globalThis.window.location.search).toBe("");
    act(() =>
      navigation.navigate(
        `${PROJECT_ROUTE}?columns=status&group=status&layout=list`
      )
    );
    await waitFor(() => expect(result.current.layout).toBe("list"));
    expect(result.current.groupBy).toBe("status");
  });
  it("never replaces the URL with the previous params after an outside navigation changes an owned param", async () => {
    const { navigation, result } = renderAtProjectRoute(
      "layout=board&group=status",
      {
        hasDateDimension: false,
        defaultGroupBy: "status",
        defaultVisibleColumnIds: ["owner", "status"],
      }
    );
    await waitFor(() => expect(result.current.layout).toBe("board"));

    act(() => navigation.navigate(`${PROJECT_ROUTE}?layout=list&group=status`));
    await waitFor(() => expect(result.current.layout).toBe("list"));

    expect(queryOf(navigation.getCurrentHref()).get("layout")).not.toBe(
      "board"
    );
  });
  it("keeps a matching descendant's ancestor and restores explicit collapse when the filter clears", async () => {
    const options = {
      artifacts: [root, child],
      controlledArtifacts: true,
      onOpenArtifact,
      currentUser: { id: "user", name: "User" },
      hasDateDimension: false,
      boardRootOnly: true,
      hierarchy: { maxVisibleLevels: 4 },
    };
    const first = renderHook(
      () =>
        useGenericArtifactListController({
          ...options,
          controlledFavoriteIds: new Set([child.id]),
        }),
      { wrapper: PageUrlNavigation }
    );
    await waitFor(() =>
      expect(first.result.current.hierarchyView.isExpanded(root.id)).toBe(true)
    );
    act(() => first.result.current.hierarchyView.toggleExpanded(root.id));
    expect(first.result.current.hierarchyView.isExpanded(root.id)).toBe(false);
    act(() =>
      first.result.current.setFilters((filters) => ({
        ...filters,
        favoritesOnly: true,
      }))
    );
    await waitFor(() =>
      expect(
        first.result.current.hierarchyView.orderedArtifacts.map((row) => row.id)
      ).toEqual(["root", "child"])
    );
    expect(first.result.current.matchingArtifacts.map((row) => row.id)).toEqual(
      ["child"]
    );
    act(() =>
      first.result.current.setFilters((filters) => ({
        ...filters,
        favoritesOnly: false,
      }))
    );
    await waitFor(() =>
      expect(first.result.current.hierarchyView.isExpanded(root.id)).toBe(false)
    );
  });
  it("keeps a chosen grouping through a reload of the bare project route", async () => {
    const options = {
      rememberedView: projectArtifactRememberedView("team-1", "project-1"),
    };
    const first = renderAtProjectRoute("", options);
    act(() => first.result.current.setGroupBy("status"));
    first.unmount();

    const reloaded = renderAtProjectRoute("", options);
    expect(reloaded.result.current.groupBy).toBe("status");
    await waitFor(() =>
      expect(queryOf(reloaded.navigation.getCurrentHref()).get("group")).toBe(
        "status"
      )
    );
  });
  it("keeps each subtree under its root's secondary grouping field", async () => {
    const parent = { ...root, owner: "Ada", ownerId: "ada" };
    const descendant = { ...child, owner: "Grace", ownerId: "grace" };
    const { result } = renderAtProjectRoute("group=status&subgroup=owner", {
      artifacts: [parent, descendant],
    });
    await waitFor(() => expect(result.current.secondaryGroupBy).toBe("owner"));
    const group = result.current.groupedArtifacts?.find((item) =>
      item.items.some((row) => row.id === root.id)
    );
    const subgroup = group?.subgroups?.find((item) =>
      item.items.some((row) => row.id === root.id)
    );
    expect(subgroup?.items.map((row) => row.id)).toEqual([root.id, child.id]);
    expect(
      group?.subgroups?.some(
        (item) =>
          item.items.some((row) => row.id === child.id) &&
          item.key !== subgroup?.key
      )
    ).toBe(false);
  });
});

const PROJECT_ROUTE = "/teams/team-1/projects/project-1";
const AUTH = createStaticAuthAdapter({ orgId: "org-1", userId: "user-1" });
const FLAGS = createStaticFeatureFlagAdapter({ enabledFlags: [] });

function renderAtProjectRoute(
  search: string,
  options: Partial<Parameters<typeof useGenericArtifactListController>[0]>
) {
  const navigation = createMemoryNavigation({
    initialPath: `${PROJECT_ROUTE}?${search}`,
  });
  const rendered = renderHook(
    () =>
      useGenericArtifactListController({
        artifacts: [root, child],
        controlledArtifacts: true,
        currentUser: { id: "user", name: "User" },
        onOpenArtifact,
        boardRootOnly: true,
        hierarchy: { maxVisibleLevels: 4 },
        ...options,
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <AuthAdapterProvider adapter={AUTH}>
          <FeatureFlagAdapterProvider adapter={FLAGS}>
            <NavigationProvider adapter={navigation.adapter}>
              {children}
            </NavigationProvider>
          </FeatureFlagAdapterProvider>
        </AuthAdapterProvider>
      ),
    }
  );
  return { ...rendered, navigation };
}

function queryOf(href: string): URLSearchParams {
  return new URLSearchParams(href.split("?")[1] ?? "");
}
