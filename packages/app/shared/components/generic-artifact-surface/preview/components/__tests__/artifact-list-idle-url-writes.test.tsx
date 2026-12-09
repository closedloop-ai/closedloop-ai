// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageUrlNavigation } from "../../../../../test-fixtures/page-url-navigation";
import { ArtifactKind } from "../../fixtures";
import { useGenericArtifactListController } from "../artifact-list-shell-controller";
import { GenericArtifactListView } from "../artifact-shells";
import {
  listRow,
  renderListController,
} from "./support/list-controller-harness";
import {
  idleSteps,
  RouterSyncedHost,
  restoreNativeReplaceState,
  routerSync,
} from "./support/router-sync";

const ROWS = [
  listRow("one", { kind: ArtifactKind.Document, owner: "Ada" }),
  listRow("two", { kind: ArtifactKind.Document, owner: "Grace" }),
];
const PERSISTENCE_KEY = "iss-13074-list";
const IDLE_STEPS = 30;
const TEST_TIMEOUT_MS = 15_000;

let controller: ReturnType<typeof useGenericArtifactListController> | undefined;

beforeEach(() => {
  routerSync.writes = 0;
  controller = undefined;
  window.history.replaceState({}, "", "/org/documents");
  localStorage.clear();
});

afterEach(() => {
  restoreNativeReplaceState();
});

function ListHost() {
  const current = useGenericArtifactListController({
    artifacts: ROWS,
    controlledArtifacts: true,
    onOpenArtifact: vi.fn(),
    persistenceKey: PERSISTENCE_KEY,
  });
  controller = current;
  return <GenericArtifactListView controller={current} host={{}} />;
}

async function mountSettled() {
  render(
    <RouterSyncedHost onCommit={() => undefined}>
      {() => <ListHost />}
    </RouterSyncedHost>,
    { wrapper: PageUrlNavigation }
  );
  await idleSteps(IDLE_STEPS);
  routerSync.writes = 0;
  if (!controller) {
    throw new Error("Artifact list host did not mount");
  }
  return controller;
}

function searchParam(key: string): string | null {
  return new URL(window.location.href).searchParams.get(key);
}

describe("artifact list preference sets", () => {
  it("keep their identity across renders while the contents hold", () => {
    const { result, rerender } = renderListController({
      artifacts: ROWS,
      onOpenArtifact: vi.fn(),
      persistenceKey: PERSISTENCE_KEY,
    });
    const metrics = result.current.visibleMetricKeys;
    const columns = result.current.visibleColumnIds;

    rerender({
      artifacts: ROWS,
      onOpenArtifact: vi.fn(),
      persistenceKey: PERSISTENCE_KEY,
    });

    expect(result.current.visibleMetricKeys).toBe(metrics);
    expect(result.current.visibleColumnIds).toBe(columns);
  });

  it("take a new identity when the contents change", () => {
    const { result } = renderListController({
      artifacts: ROWS,
      onOpenArtifact: vi.fn(),
      persistenceKey: PERSISTENCE_KEY,
    });
    const metrics = result.current.visibleMetricKeys;
    const [dropped, ...kept] = [...metrics];

    act(() => result.current.setVisibleMetricKeys(new Set(kept)));

    expect(result.current.visibleMetricKeys).not.toBe(metrics);
    expect([...result.current.visibleMetricKeys]).toEqual(kept);
    expect(result.current.visibleMetricKeys.has(dropped ?? "")).toBe(false);
  });
});

describe("artifact list URL writes (ISS-13074)", () => {
  it("settles with no URL writes while idle", {
    timeout: TEST_TIMEOUT_MS,
  }, async () => {
    await mountSettled();
    await idleSteps(IDLE_STEPS);

    expect(routerSync.writes).toBe(0);
  });

  it("writes the URL once for a sort change", {
    timeout: TEST_TIMEOUT_MS,
  }, async () => {
    const list = await mountSettled();

    act(() => {
      list.setSortBy("updated");
      list.setSortActive(true);
    });
    await idleSteps(IDLE_STEPS);

    expect(routerSync.writes).toBe(1);
    expect(searchParam("sortBy")).toBe("updated");
  });

  it("writes the URL once for a filter change", {
    timeout: TEST_TIMEOUT_MS,
  }, async () => {
    const list = await mountSettled();

    act(() => {
      list.setFilters((filters) => ({ ...filters, owners: ["Ada"] }));
    });
    await idleSteps(IDLE_STEPS);

    expect(routerSync.writes).toBe(1);
    expect(searchParam("owners")).toBe("Ada");
  });

  it("writes the URL once for a column change", {
    timeout: TEST_TIMEOUT_MS,
  }, async () => {
    const list = await mountSettled();
    const [first] = [...list.visibleColumnIds];

    act(() => {
      list.setVisibleColumnIds(
        (columns) => new Set([...columns].filter((id) => id !== first))
      );
    });
    await idleSteps(IDLE_STEPS);

    expect(routerSync.writes).toBe(1);
    expect(searchParam("columns")?.split(",")).not.toContain(first);
  });

  it("writes the URL once for a metric change", {
    timeout: TEST_TIMEOUT_MS,
  }, async () => {
    const list = await mountSettled();
    const [first] = [...list.visibleMetricKeys];

    act(() => {
      list.setVisibleMetricKeys(
        (metrics) => new Set([...metrics].filter((key) => key !== first))
      );
    });
    await idleSteps(IDLE_STEPS);

    expect(routerSync.writes).toBe(1);
    expect(searchParam("metrics")?.split(",")).not.toContain(first);
  });
});
