import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { type GenericArtifact, genericArtifacts } from "../../fixtures";
import { useArtifactHierarchyView } from "../artifact-hierarchy-view";

const root = { ...genericArtifacts[0]!, id: "root", parentArtifactId: null };
const child = { ...root, id: "child", parentArtifactId: root.id };
const artifacts: GenericArtifact[] = [root, child];
const compareArtifacts = () => 0;

describe("hierarchy expansion during asynchronous reads", () => {
  it("uses a controlled expansion owner", () => {
    const { result } = renderHook(() => {
      const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
        new Set()
      );
      return useArtifactHierarchyView({
        artifacts,
        filteredArtifacts: artifacts,
        filterKey: "",
        filtersActive: false,
        compareArtifacts,
        hierarchy: {
          maxVisibleLevels: 4,
          controlledExpansion: { expandedIds, onChange: setExpandedIds },
        },
        sortActive: false,
      });
    });

    expect(result.current.isExpanded(root.id)).toBe(false);
    act(() => result.current.toggleExpanded(root.id));
    expect(result.current.isExpanded(root.id)).toBe(true);
    expect(result.current.orderedArtifacts.map((row) => row.id)).toEqual([
      root.id,
      child.id,
    ]);
  });

  it("waits for rows before initializing expansion", async () => {
    const { result, rerender } = renderHook(
      ({ rows }: { rows: GenericArtifact[] }) =>
        useArtifactHierarchyView({
          artifacts: rows,
          filteredArtifacts: rows,
          filterKey: "",
          filtersActive: false,
          compareArtifacts,
          hierarchy: { maxVisibleLevels: 4 },
          sortActive: false,
        }),
      { initialProps: { rows: emptyArtifacts } }
    );
    rerender({ rows: artifacts });
    await waitFor(() => expect(result.current.isExpanded(root.id)).toBe(true));
    expect(result.current.orderedArtifacts.map((row) => row.id)).toEqual([
      root.id,
      child.id,
    ]);
    act(() => result.current.toggleExpanded(root.id));
    rerender({ rows: emptyArtifacts });
    rerender({ rows: [...artifacts] });
    expect(result.current.isExpanded(root.id)).toBe(false);
    expect(result.current.orderedArtifacts.map((row) => row.id)).toEqual([
      root.id,
    ]);
  });

  it("does not settle on the empty loading result when a filter is already active", async () => {
    const { result, rerender } = renderHook(
      ({ rows, filtering }: { rows: GenericArtifact[]; filtering: boolean }) =>
        useArtifactHierarchyView({
          artifacts: rows,
          filteredArtifacts: rows.filter((row) => row.id === child.id),
          filterKey: "",
          filtersActive: filtering,
          compareArtifacts,
          hierarchy: { maxVisibleLevels: 4 },
          sortActive: false,
        }),
      { initialProps: { rows: emptyArtifacts, filtering: true } }
    );
    rerender({ rows: artifacts, filtering: true });
    await waitFor(() => expect(result.current.isExpanded(root.id)).toBe(true));
    rerender({ rows: artifacts, filtering: false });
    expect(result.current.isExpanded(root.id)).toBe(true);
  });
});

const emptyArtifacts: GenericArtifact[] = [];

describe("filter-opened paths under one filter (ISS-13032)", () => {
  it("opens a new match's parent and keeps the reader's collapse", () => {
    const otherRoot = { ...root, id: "other-root" };
    const lateMatch = {
      ...root,
      id: "late-match",
      parentArtifactId: otherRoot.id,
    };
    const { result, rerender } = renderHook(
      ({ rows, matches }: { rows: GenericArtifact[]; matches: string[] }) => {
        const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
          new Set()
        );
        return useArtifactHierarchyView({
          artifacts: rows,
          filteredArtifacts: rows.filter((row) => matches.includes(row.id)),
          filterKey: "same-filter",
          filtersActive: true,
          compareArtifacts,
          hierarchy: {
            maxVisibleLevels: 4,
            controlledExpansion: { expandedIds, onChange: setExpandedIds },
          },
          sortActive: false,
        });
      },
      {
        initialProps: {
          rows: [root, child, otherRoot],
          matches: [child.id],
        },
      }
    );
    expect(result.current.isExpanded(root.id)).toBe(true);
    act(() => result.current.toggleExpanded(root.id));
    expect(result.current.isExpanded(root.id)).toBe(false);

    rerender({
      rows: [root, child, otherRoot, lateMatch],
      matches: [child.id, lateMatch.id],
    });

    expect(result.current.isExpanded(otherRoot.id)).toBe(true);
    expect(result.current.isExpanded(root.id)).toBe(false);
  });
});
