import type { ProductGridTableV2Props } from "@repo/app/shared/components/product-grid-table-v2";
import { GRID_TABLE_V2_CAPABILITY_KINDS } from "@repo/app/shared/lib/grid-table-v2-capability-kinds";
import { screen } from "@testing-library/react";
import { isValidElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ARTIFACT_LIST_DRAG_SOURCE,
  ARTIFACT_LIST_GRID_CAPABILITIES,
  ARTIFACT_LIST_HIERARCHY_ONLY_CAPABILITIES,
  ARTIFACT_LIST_HIERARCHY_ONLY_NESTED_CAPABILITIES,
  ARTIFACT_LIST_HIERARCHY_SOURCE,
} from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-grid-capabilities";
import {
  mountProjectArtifactList,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  tree,
} from "./support/project-artifact-list-live-harness";

const gridCapture = vi.hoisted((): { calls: Record<string, unknown>[] } => ({
  calls: [],
}));

vi.mock(
  "@repo/app/shared/components/product-grid-table-v2",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/app/shared/components/product-grid-table-v2")
      >();
    return {
      ...actual,
      ProductGridTableV2: <T,>(props: ProductGridTableV2Props<T>) => {
        gridCapture.calls.push({ ...props });
        return <actual.ProductGridTableV2 {...props} />;
      },
    };
  }
);

const mocks = projectArtifactListMocks();

beforeEach(() => {
  resetProjectArtifactListMocks();
  gridCapture.calls.length = 0;
  mocks.realView = true;
});

describe("ISS-13431 flat/tree capability contract", () => {
  it("AC-8 compares every production GridTableV2 capability in both rendered modes", () => {
    const flat = captureGrid("flat");
    const hierarchy = captureGrid("tree");
    expect(ARTIFACT_LIST_GRID_CAPABILITIES).toEqual({
      columns: expect.any(Function),
      favorite: expect.any(Function),
      inlineCreate: expect.any(Function),
      lead: expect.any(Function),
      trailingHeader: expect.any(Function),
    });
    expect(ARTIFACT_LIST_HIERARCHY_SOURCE).toEqual({
      document: "PRD-726",
      versionId: "01a164ed-0461-74fd-8164-7cc826f54e9c",
      quote:
        "compact indentation, disclosure controls, connector treatment, parent-child row order, preserved expansion, and accessible tree-grid semantics",
    });
    expect(ARTIFACT_LIST_DRAG_SOURCE).toEqual({
      document: "ISS-13431",
      versionId: "01a18eba-e07a-729a-a088-690192818418",
      quote:
        "below 768px, All Artifacts hides the drag handle and collapses the empty expand slot; only rows with children keep the expand control. Drag reordering remains available at 768px and wider.",
    });
    expect(ARTIFACT_LIST_HIERARCHY_ONLY_CAPABILITIES).toEqual({
      canDropOnRow: ARTIFACT_LIST_DRAG_SOURCE,
      compactTreeLead: ARTIFACT_LIST_HIERARCHY_SOURCE,
      getChildren: ARTIFACT_LIST_HIERARCHY_SOURCE,
      onRowDrop: ARTIFACT_LIST_DRAG_SOURCE,
      rowDragPreviewLabel: ARTIFACT_LIST_DRAG_SOURCE,
      rowExpansion: ARTIFACT_LIST_HIERARCHY_SOURCE,
    });

    for (const key of Object.keys(GRID_TABLE_V2_CAPABILITY_KINDS)) {
      const hierarchyOnly = Object.entries(
        ARTIFACT_LIST_HIERARCHY_ONLY_CAPABILITIES
      ).find(([name]) => name === key);
      if (hierarchyOnly) {
        continue;
      }
      expect(
        capabilityState(flat[key], key, flat.gridTemplateColumns),
        `flat-only GridTableV2 capability: ${key}`
      ).toEqual(
        capabilityState(hierarchy[key], key, hierarchy.gridTemplateColumns)
      );
    }

    for (const key of Object.keys(ARTIFACT_LIST_HIERARCHY_ONLY_CAPABILITIES)) {
      expect(capabilityState(flat[key]), `${key} is hierarchy-only`).toBe(
        "absent"
      );
      expect(
        capabilityState(hierarchy[key]),
        `${key} is active in the tree`
      ).not.toBe("absent");
    }
    expect(
      ARTIFACT_LIST_HIERARCHY_ONLY_NESTED_CAPABILITIES[
        "renderAfterRows.props.gridTemplateColumns"
      ]
    ).toBe(ARTIFACT_LIST_HIERARCHY_SOURCE);
  });

  it("AC-8 rejects a missing nested Filter or Group header action", () => {
    const bothActions = capabilityState({
      getFilterContent: () => null,
      onGroup: () => undefined,
    });
    expect(capabilityState({ getFilterContent: () => null })).not.toEqual(
      bothActions
    );
    expect(capabilityState({ onGroup: () => undefined })).not.toEqual(
      bothActions
    );
  });

  it("keeps placeholder help text out of both production Name headers", () => {
    expect(captureGrid("flat").leadingTooltip).toBeUndefined();
    expect(captureGrid("tree").leadingTooltip).toBeUndefined();
  });
});

function captureGrid(mode: "flat" | "tree"): Record<string, unknown> {
  gridCapture.calls.length = 0;
  const mounted = mountProjectArtifactList(
    "group=none",
    tree,
    mode === "flat" ? "issues" : "all"
  );
  screen.getByRole(mode === "flat" ? "grid" : "treegrid");
  const props = gridCapture.calls.at(-1);
  mounted.unmount();
  if (!props) {
    throw new Error(`Expected the ${mode} production grid mount`);
  }
  return props;
}

function capabilityState(
  value: unknown,
  path = "",
  gridTemplateColumns?: unknown
): unknown {
  if (Object.hasOwn(ARTIFACT_LIST_HIERARCHY_ONLY_NESTED_CAPABILITIES, path)) {
    return value === gridTemplateColumns ? "bound-to-grid-template" : value;
  }
  if (value === undefined || value === null) {
    return "absent";
  }
  if (
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  ) {
    return value;
  }
  if (typeof value === "function") {
    return "function";
  }
  if (isValidElement(value)) {
    return {
      elementType:
        typeof value.type === "function" ? value.type.name : String(value.type),
      props: capabilityState(value.props, `${path}.props`, gridTemplateColumns),
    };
  }
  if (Array.isArray(value)) {
    return value.map((item, index) =>
      capabilityState(item, `${path}.${index}`, gridTemplateColumns)
    );
  }
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [
          key,
          capabilityState(nested, `${path}.${key}`, gridTemplateColumns),
        ])
    );
  }
  return String(value);
}
