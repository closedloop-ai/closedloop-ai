import type { Artifact } from "@repo/api/src/types/artifact";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { DISPLAYED_ARTIFACT_STATUS } from "@repo/api/src/types/artifact-status";
import { Priority } from "@repo/api/src/types/common";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { GitHubPRState } from "@repo/api/src/types/github";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { ownRecordKey } from "@repo/app/shared/remembered-view/remembered-view-record-key";
import { makeProject } from "@repo/app/shared/test-fixtures/project";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  type DateFilter,
  DateFilterField,
  DatePreset,
  type TableFilters,
  useTableFilters,
} from "../use-table-filters";
import { makeFilterItem } from "./table-filter-fixtures";

function makeItem(id: string, status: DocumentStatus): DocumentRowItem {
  return {
    kind: "document",
    data: {
      id,
      title: `Item ${id}`,
      type: DocumentType.Prd,
      slug: `item-${id}`,
      status,
      priority: Priority.Medium,
      assigneeId: null,
      assignee: null,
    } as unknown as DocumentWithProject,
  };
}

const ITEM_DRAFT = makeItem("1", DocumentStatus.Draft);
const ITEM_IN_PROGRESS = makeItem("2", DocumentStatus.ChangesRequested);
const ITEM_IN_REVIEW = makeItem("3", DocumentStatus.InReview);
const ITEM_EXECUTED = makeItem("4", DocumentStatus.Executed);
const ITEM_OBSOLETE = makeItem("5", DocumentStatus.Obsolete);
const ITEM_APPROVED = makeItem("6", DocumentStatus.Approved);

const ALL_STATUS_ITEMS = [
  ITEM_DRAFT,
  ITEM_IN_PROGRESS,
  ITEM_IN_REVIEW,
  ITEM_EXECUTED,
  ITEM_OBSOLETE,
  ITEM_APPROVED,
];

function makeBranchItem(id: string, status: GitHubPRState): DocumentRowItem {
  return {
    kind: "branch",
    data: {
      id,
      name: `Branch ${id}`,
      type: ArtifactType.Branch,
      subtype: null,
      slug: null,
      status,
      priority: null,
      assigneeId: null,
      assignee: null,
    } as unknown as Artifact,
  };
}

const BRANCH_OPEN = makeBranchItem("b1", GitHubPRState.Open);
const BRANCH_MERGED = makeBranchItem("b2", GitHubPRState.Merged);
const BRANCH_CLOSED = makeBranchItem("b3", GitHubPRState.Closed);

const ALL_BRANCH_ITEMS = [BRANCH_OPEN, BRANCH_MERGED, BRANCH_CLOSED];

function makeSessionItem(id: string, status: string): DocumentRowItem {
  return {
    kind: "session",
    data: {
      id,
      name: `Session ${id}`,
      type: ArtifactType.Session,
      subtype: null,
      slug: null,
      status,
      priority: null,
      assigneeId: null,
      assignee: null,
    } as unknown as Artifact,
  };
}

const SESSION_ACTIVE = makeSessionItem("s1", "active");
const SESSION_COMPLETED = makeSessionItem("s2", SESSION_STATUS.INACTIVE);
const SESSION_FAILED = makeSessionItem("s3", SESSION_STATUS.ERROR);

const ALL_SESSION_ITEMS = [SESSION_ACTIVE, SESSION_COMPLETED, SESSION_FAILED];

describe("useTableFilters — hideCompletedItems", () => {
  describe("initial state", () => {
    test("hideCompletedItems is true on init", () => {
      const { result } = renderHook(() =>
        useTableFilters({ items: ALL_STATUS_ITEMS })
      );

      expect(result.current.filters.hideCompletedItems).toBe(true);
    });

    test("clearAllFilters resets hideCompletedItems to false", () => {
      const { result } = renderHook(() =>
        useTableFilters({ items: ALL_STATUS_ITEMS })
      );

      act(() => {
        result.current.clearAllFilters();
      });

      expect(result.current.filters.hideCompletedItems).toBe(false);
    });
  });

  describe("toggleHideCompletedItems", () => {
    test("flips hideCompletedItems from true to false", () => {
      const { result } = renderHook(() =>
        useTableFilters({ items: ALL_STATUS_ITEMS })
      );

      expect(result.current.filters.hideCompletedItems).toBe(true);

      act(() => {
        result.current.toggleHideCompletedItems();
      });

      expect(result.current.filters.hideCompletedItems).toBe(false);
    });

    test("flips hideCompletedItems from false to true", () => {
      const { result } = renderHook(() =>
        useTableFilters({ items: ALL_STATUS_ITEMS })
      );

      act(() => {
        result.current.clearAllFilters();
      });

      expect(result.current.filters.hideCompletedItems).toBe(false);

      act(() => {
        result.current.toggleHideCompletedItems();
      });

      expect(result.current.filters.hideCompletedItems).toBe(true);
    });
  });

  describe("applyFilters with hideCompletedItems", () => {
    test("excludes Executed and Obsolete documents but keeps Approved when hideCompletedItems is true", () => {
      const { result } = renderHook(() =>
        useTableFilters({ items: ALL_STATUS_ITEMS })
      );

      expect(result.current.filters.hideCompletedItems).toBe(true);

      const filtered = result.current.applyFilters(ALL_STATUS_ITEMS);

      expect(filtered).toContain(ITEM_DRAFT);
      expect(filtered).toContain(ITEM_IN_PROGRESS);
      expect(filtered).toContain(ITEM_IN_REVIEW);
      expect(filtered).toContain(ITEM_APPROVED);
      expect(filtered).not.toContain(ITEM_EXECUTED);
      expect(filtered).not.toContain(ITEM_OBSOLETE);
    });

    test("includes Executed and Obsolete items when hideCompletedItems is false", () => {
      const { result } = renderHook(() =>
        useTableFilters({ items: ALL_STATUS_ITEMS })
      );

      act(() => {
        result.current.toggleHideCompletedItems();
      });

      expect(result.current.filters.hideCompletedItems).toBe(false);

      const filtered = result.current.applyFilters(ALL_STATUS_ITEMS);

      expect(filtered).toContain(ITEM_EXECUTED);
      expect(filtered).toContain(ITEM_OBSOLETE);
      expect(filtered).toHaveLength(ALL_STATUS_ITEMS.length);
    });

    test("excludes merged and closed branch/PR rows when hideCompletedItems is true", () => {
      const items = [...ALL_STATUS_ITEMS, ...ALL_BRANCH_ITEMS];
      const { result } = renderHook(() => useTableFilters({ items }));

      expect(result.current.filters.hideCompletedItems).toBe(true);

      const filtered = result.current.applyFilters(items);

      expect(filtered).toContain(BRANCH_OPEN);
      expect(filtered).not.toContain(BRANCH_MERGED);
      expect(filtered).not.toContain(BRANCH_CLOSED);
    });

    test("includes merged and closed branch/PR rows when hideCompletedItems is false", () => {
      const items = [...ALL_STATUS_ITEMS, ...ALL_BRANCH_ITEMS];
      const { result } = renderHook(() => useTableFilters({ items }));

      act(() => {
        result.current.toggleHideCompletedItems();
      });

      const filtered = result.current.applyFilters(items);

      expect(filtered).toContain(BRANCH_OPEN);
      expect(filtered).toContain(BRANCH_MERGED);
      expect(filtered).toContain(BRANCH_CLOSED);
    });

    test("excludes terminal session rows when hideCompletedItems is true (FEA-1763 Phase 2)", () => {
      const items = [...ALL_STATUS_ITEMS, ...ALL_SESSION_ITEMS];
      const { result } = renderHook(() => useTableFilters({ items }));

      expect(result.current.filters.hideCompletedItems).toBe(true);

      const filtered = result.current.applyFilters(items);

      expect(filtered).toContain(SESSION_ACTIVE);
      expect(filtered).not.toContain(SESSION_COMPLETED);
      expect(filtered).not.toContain(SESSION_FAILED);
    });

    test("hideCompletedItems filter runs even when no category filters are active", () => {
      const { result } = renderHook(() =>
        useTableFilters({ items: ALL_STATUS_ITEMS })
      );

      expect(result.current.filters.assigneeIds).toHaveLength(0);
      expect(result.current.filters.statuses).toHaveLength(0);
      expect(result.current.filters.priorities).toHaveLength(0);
      expect(result.current.filters.date).toBeNull();

      const filtered = result.current.applyFilters(ALL_STATUS_ITEMS);

      expect(filtered).not.toContain(ITEM_EXECUTED);
      expect(filtered).not.toContain(ITEM_OBSOLETE);
      expect(filtered).toContain(ITEM_APPROVED);
    });
  });

  describe("activeFilterCount", () => {
    test("counts hideCompletedItems as one active filter when enabled", () => {
      const { result } = renderHook(() =>
        useTableFilters({ items: ALL_STATUS_ITEMS })
      );

      act(() => {
        result.current.toggleHideCompletedItems();
      });
      const countWithout = result.current.activeFilterCount;

      act(() => {
        result.current.toggleHideCompletedItems();
      });
      const countWith = result.current.activeFilterCount;

      expect(countWith).toBe(countWithout + 1);
    });

    test("does not count hideCompletedItems when disabled", () => {
      const { result } = renderHook(() =>
        useTableFilters({ items: ALL_STATUS_ITEMS })
      );

      act(() => {
        result.current.clearAllFilters();
      });

      expect(result.current.activeFilterCount).toBe(0);
    });
  });
});

function seedFilters(
  key: string,
  data: Record<string, unknown>,
  mergeDefaults = true
) {
  const defaults: TableFilters = {
    assigneeIds: [],
    assignToMe: false,
    hideCompletedItems: true,
    statuses: [],
    priorities: [],
    date: null,
    tagIds: [],
    favoritesOnly: false,
  };
  localStorage.setItem(
    ownRecordKey(key),
    JSON.stringify({ filters: mergeDefaults ? { ...defaults, ...data } : data })
  );
}

describe("useTableFilters — persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-25T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("remembers filters in their record when persistenceKey is provided", () => {
    const { result } = renderHook(() =>
      useTableFilters({ items: [], persistenceKey: "test:filters" })
    );

    act(() => {
      result.current.toggleStatus(DocumentStatus.Draft);
    });

    expect(storedFilters().statuses).toContain(DocumentStatus.Draft);
    expect(localStorage.getItem("test:filters")).toBeNull();
  });

  test("restores filters from localStorage on mount", () => {
    seedFilters("test:filters", { statuses: [DocumentStatus.Draft] });

    const { result } = renderHook(() =>
      useTableFilters({ items: [], persistenceKey: "test:filters" })
    );

    expect(result.current.filters.statuses).toContain(DocumentStatus.Draft);
  });

  test("clearAllFilters persists INITIAL_FILTERS with hideCompletedItems false", () => {
    const { result } = renderHook(() =>
      useTableFilters({ items: [], persistenceKey: "test:filters" })
    );

    act(() => {
      result.current.clearAllFilters();
    });

    const stored = storedFilters();
    expect(stored.hideCompletedItems).toBe(false);
    expect(stored.statuses).toEqual([]);
    expect(stored.assigneeIds).toEqual([]);
  });

  test("defaults a version-skewed non-array status value on restore", () => {
    seedFilters("test:filters", {
      statuses: DocumentStatus.InReview,
    });

    const { result } = renderHook(() =>
      useTableFilters({ items: [], persistenceKey: "test:filters" })
    );

    expect(result.current.filters.statuses).toEqual([]);
  });

  test("defaults version-skewed persisted filters with both arrays absent", () => {
    seedFilters("test:filters", {}, false);

    const { result } = renderHook(() =>
      useTableFilters({ items: [], persistenceKey: "test:filters" })
    );

    expect(result.current.filters).toEqual({
      assigneeIds: [],
      assignToMe: false,
      hideCompletedItems: true,
      favoritesOnly: false,
      statuses: [],
      priorities: [],
      date: null,
      tagIds: [],
    });
  });

  test("preserves well-formed filters while stripping invalid enum members", () => {
    seedFilters(
      "test:filters",
      {
        assigneeIds: ["user-1"],
        assignToMe: true,
        hideCompletedItems: false,
        favoritesOnly: true,
        statuses: [
          DocumentStatus.Draft,
          DISPLAYED_ARTIFACT_STATUS.Unknown,
          7,
          "INVALID_STATUS",
        ],
        priorities: [Priority.High, null, "INVALID_PRIORITY"],
        date: null,
        tagIds: ["tag-1"],
      },
      false
    );

    const { result } = renderHook(() =>
      useTableFilters({ items: [], persistenceKey: "test:filters" })
    );

    expect(result.current.filters).toEqual({
      assigneeIds: ["user-1"],
      assignToMe: true,
      hideCompletedItems: false,
      favoritesOnly: true,
      statuses: [DocumentStatus.Draft],
      priorities: [Priority.High],
      date: null,
      tagIds: ["tag-1"],
    });
  });

  test("revives date filter ISO strings as Date objects", () => {
    const startDate = new Date("2025-01-01T00:00:00.000Z");
    const endDate = new Date("2025-01-31T23:59:59.000Z");
    const dateFilter: DateFilter = {
      field: DateFilterField.CreatedAt,
      preset: DatePreset.Custom,
      startDate,
      endDate,
    };
    seedFilters("test:filters", { date: dateFilter });

    const { result } = renderHook(() =>
      useTableFilters({ items: [], persistenceKey: "test:filters" })
    );

    expect(result.current.filters.date).not.toBeNull();
    expect(result.current.filters.date!.startDate).toBeInstanceOf(Date);
    expect(result.current.filters.date!.endDate).toBeInstanceOf(Date);
    expect(result.current.filters.date!.startDate!.toISOString()).toBe(
      startDate.toISOString()
    );
  });

  test("does not write to localStorage when persistenceKey is omitted", () => {
    const { result } = renderHook(() => useTableFilters({ items: [] }));

    act(() => {
      result.current.toggleStatus(DocumentStatus.Draft);
    });

    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key !== "__view-state-noop__") {
        keys.push(key);
      }
    }
    expect(keys).toHaveLength(0);
  });
});

describe("useTableFilters — favoritesOnly", () => {
  const FAVORITE_IDS = ["1", "3"];

  describe("toggleFavoritesOnly", () => {
    test("flips favoritesOnly from false to true", () => {
      const { result } = renderHook(() =>
        useTableFilters({
          items: ALL_STATUS_ITEMS,
          favoriteArtifactIds: FAVORITE_IDS,
        })
      );

      expect(result.current.filters.favoritesOnly).toBe(false);

      act(() => {
        result.current.toggleFavoritesOnly();
      });

      expect(result.current.filters.favoritesOnly).toBe(true);
    });
  });

  describe("applyFilters with favoritesOnly", () => {
    test("shows only favorited items when favoritesOnly is true", () => {
      const { result } = renderHook(() =>
        useTableFilters({
          items: ALL_STATUS_ITEMS,
          favoriteArtifactIds: FAVORITE_IDS,
        })
      );

      act(() => {
        result.current.toggleHideCompletedItems();
        result.current.toggleFavoritesOnly();
      });

      const filtered = result.current.applyFilters(ALL_STATUS_ITEMS);

      expect(filtered.map((i) => i.data.id)).toEqual(["1", "3"]);
    });

    test("returns empty list when favoritesOnly is true and no favorites exist", () => {
      const { result } = renderHook(() =>
        useTableFilters({ items: ALL_STATUS_ITEMS, favoriteArtifactIds: [] })
      );

      act(() => {
        result.current.toggleHideCompletedItems();
        result.current.toggleFavoritesOnly();
      });

      const filtered = result.current.applyFilters(ALL_STATUS_ITEMS);

      expect(filtered).toHaveLength(0);
    });

    test("passes through project-kind items regardless of favorites", () => {
      const projectItem: DocumentRowItem = {
        kind: "project",
        data: makeProject({ id: "proj-99", name: "Test Project" }),
      };
      const items = [...ALL_STATUS_ITEMS, projectItem];

      const { result } = renderHook(() =>
        useTableFilters({ items, favoriteArtifactIds: FAVORITE_IDS })
      );

      act(() => {
        result.current.toggleHideCompletedItems();
        result.current.toggleFavoritesOnly();
      });

      const filtered = result.current.applyFilters(items);

      expect(filtered).toContain(projectItem);
    });
  });

  describe("activeFilterCount and chips", () => {
    test("counts favoritesOnly as one active filter", () => {
      const { result } = renderHook(() =>
        useTableFilters({
          items: ALL_STATUS_ITEMS,
          favoriteArtifactIds: FAVORITE_IDS,
        })
      );

      act(() => {
        result.current.clearAllFilters();
      });

      const countBefore = result.current.activeFilterCount;

      act(() => {
        result.current.toggleFavoritesOnly();
      });

      expect(result.current.activeFilterCount).toBe(countBefore + 1);
    });

    test("includes My Favorites chip when favoritesOnly is true", () => {
      const { result } = renderHook(() =>
        useTableFilters({
          items: ALL_STATUS_ITEMS,
          favoriteArtifactIds: FAVORITE_IDS,
        })
      );

      act(() => {
        result.current.toggleFavoritesOnly();
      });

      const chips = result.current.activeChips;
      expect(chips.some((c) => c.category === "favorites")).toBe(true);
    });

    test("clearAllFilters resets favoritesOnly to false", () => {
      const { result } = renderHook(() =>
        useTableFilters({
          items: ALL_STATUS_ITEMS,
          favoriteArtifactIds: FAVORITE_IDS,
        })
      );

      act(() => {
        result.current.toggleFavoritesOnly();
      });
      expect(result.current.filters.favoritesOnly).toBe(true);

      act(() => {
        result.current.clearAllFilters();
      });
      expect(result.current.filters.favoritesOnly).toBe(false);
    });
  });
});

describe("useTableFilters — document-only filters vs non-document rows", () => {
  const MIXED_ITEMS = [
    ITEM_DRAFT,
    ITEM_IN_PROGRESS,
    BRANCH_OPEN,
    SESSION_ACTIVE,
  ];

  test("status filter narrows documents but keeps branch and session rows", () => {
    const { result } = renderHook(() =>
      useTableFilters({ items: MIXED_ITEMS })
    );

    act(() => {
      result.current.toggleStatus(DocumentStatus.ChangesRequested);
    });

    const filtered = result.current.applyFilters(MIXED_ITEMS);

    expect(filtered).toContain(ITEM_IN_PROGRESS);
    expect(filtered).not.toContain(ITEM_DRAFT);
    expect(filtered).toContain(BRANCH_OPEN);
    expect(filtered).toContain(SESSION_ACTIVE);
  });

  test("priority filter does not exclude branch and session rows", () => {
    const { result } = renderHook(() =>
      useTableFilters({ items: MIXED_ITEMS })
    );

    act(() => {
      result.current.togglePriority(Priority.High);
    });

    const filtered = result.current.applyFilters(MIXED_ITEMS);

    expect(filtered).not.toContain(ITEM_DRAFT);
    expect(filtered).toContain(BRANCH_OPEN);
    expect(filtered).toContain(SESSION_ACTIVE);
  });

  test("tag filter does not exclude branch and session rows", () => {
    const { result } = renderHook(() =>
      useTableFilters({ items: MIXED_ITEMS })
    );

    act(() => {
      result.current.toggleTag("tag-1");
    });

    const filtered = result.current.applyFilters(MIXED_ITEMS);

    expect(filtered).not.toContain(ITEM_DRAFT);
    expect(filtered).toContain(BRANCH_OPEN);
    expect(filtered).toContain(SESSION_ACTIVE);
  });

  test("hide-completed still applies to branch and session rows when a status filter is active", () => {
    const items = [ITEM_IN_PROGRESS, BRANCH_MERGED, SESSION_COMPLETED];
    const { result } = renderHook(() => useTableFilters({ items }));

    expect(result.current.filters.hideCompletedItems).toBe(true);

    act(() => {
      result.current.toggleStatus(DocumentStatus.ChangesRequested);
    });

    const filtered = result.current.applyFilters(items);

    expect(filtered).toContain(ITEM_IN_PROGRESS);
    expect(filtered).not.toContain(BRANCH_MERGED);
    expect(filtered).not.toContain(SESSION_COMPLETED);
  });
});

describe("useTableFilters — hide-completed terminal-session variants", () => {
  test("keeps unrecognised session spellings visible, hides canonical terminals", () => {
    const failedVariant = makeSessionItem("s9", "execution_failed");
    const errorVariant = makeSessionItem("s10", "timeout_error");
    const canonicalError = makeSessionItem("s11", SESSION_STATUS.ERROR);
    const items = [SESSION_ACTIVE, failedVariant, errorVariant, canonicalError];
    const { result } = renderHook(() => useTableFilters({ items }));

    expect(result.current.filters.hideCompletedItems).toBe(true);

    const filtered = result.current.applyFilters(items);

    expect(filtered).toContain(SESSION_ACTIVE);
    expect(filtered).toContain(failedVariant);
    expect(filtered).toContain(errorVariant);
    expect(filtered).not.toContain(canonicalError);
  });
});

describe("useTableFilters — assignees, counts, and clearing", () => {
  test("keeps assign-to-me synchronized through assignee mutations", () => {
    const { result } = renderHook(() =>
      useTableFilters({ items: [], currentUserId: "me" })
    );

    act(() => result.current.toggleAssignToMe());
    expect(result.current.filters).toMatchObject({
      assignToMe: true,
      assigneeIds: ["me"],
    });

    act(() => result.current.toggleAssignee("other"));
    expect(result.current.filters.assigneeIds).toEqual(["me", "other"]);

    act(() => result.current.toggleAssignee("me"));
    expect(result.current.filters).toMatchObject({
      assignToMe: false,
      assigneeIds: ["other"],
    });

    act(() => result.current.setAssignees(["me", "other"]));
    expect(result.current.filters.assignToMe).toBe(false);

    act(() => result.current.toggleAssignToMe());
    act(() => result.current.setAssignees(["other"]));
    expect(result.current.filters).toMatchObject({
      assignToMe: false,
      assigneeIds: ["other"],
    });
  });

  test("ignores assign-to-me without a current user", () => {
    const { result } = renderHook(() => useTableFilters({ items: [] }));

    act(() => result.current.toggleAssignToMe());

    expect(result.current.filters.assignToMe).toBe(false);
    expect(result.current.filters.assigneeIds).toEqual([]);
  });

  test("reports counts and filters unassigned, tagged, prioritized documents", () => {
    const assigned = makeFilterItem("assigned", {
      assigneeId: "person-1",
      priority: Priority.High,
      tagIds: ["tag-1"],
    });
    const unassigned = makeFilterItem("unassigned", {
      assigneeId: null,
      priority: null,
      tagIds: [],
    });
    const { result } = renderHook(() =>
      useTableFilters({ items: [assigned, unassigned] })
    );

    expect(result.current.assigneeCounts).toEqual(
      new Map([
        ["person-1", 1],
        ["__unassigned__", 1],
      ])
    );
    expect(result.current.statusCounts.get(DocumentStatus.Draft)).toBe(2);
    expect(result.current.priorityCounts).toEqual(
      new Map<string, number>([
        [Priority.High, 1],
        [PRIORITY_UNSET_VALUE, 1],
      ])
    );

    act(() => {
      result.current.toggleHideCompletedItems();
      result.current.toggleAssignee("person-1");
      result.current.togglePriority(Priority.High);
      result.current.toggleTag("tag-1");
    });

    expect(result.current.applyFilters([assigned, unassigned])).toEqual([
      assigned,
    ]);
    expect(result.current.activeFilterCount).toBe(3);
    expect(result.current.isAnyFilterActive).toBe(true);
    expect(result.current.activeChips).toEqual([
      { category: "assignee", label: "Assignee: 1" },
      { category: "priority", label: "Priority: 1" },
      { category: "tags", label: "Tags: 1" },
    ]);

    act(() => result.current.toggleAssignee("person-1"));
    act(() => result.current.togglePriority(Priority.High));
    act(() => result.current.toggleTag("tag-1"));
    expect(result.current.isAnyFilterActive).toBe(false);
  });

  test("counts priority only over the rows the priority filter decides", () => {
    const prioritized = makeFilterItem("doc-high", {
      priority: Priority.High,
    });
    const unset = makeFilterItem("doc-unset", { priority: null });
    const mixed = [prioritized, unset, BRANCH_OPEN, SESSION_ACTIVE];

    const { result } = renderHook(() => useTableFilters({ items: mixed }));

    expect(result.current.priorityCounts).toEqual(
      new Map<string, number>([
        [Priority.High, 1],
        [PRIORITY_UNSET_VALUE, 1],
      ])
    );

    act(() => result.current.togglePriority(Priority.High));
    expect(result.current.applyFilters(mixed)).toEqual([
      prioritized,
      BRANCH_OPEN,
      SESSION_ACTIVE,
    ]);
  });

  test("keeps an unrecognized priority distinct from no priority", () => {
    const unknown = makeFilterItem("doc-unknown", {
      priority: "CRITICAL" as Priority,
    });
    const unset = makeFilterItem("doc-unset", { priority: null });

    const { result } = renderHook(() =>
      useTableFilters({ items: [unknown, unset] })
    );

    expect(result.current.priorityCounts).toEqual(
      new Map<string, number>([
        ["CRITICAL", 1],
        [PRIORITY_UNSET_VALUE, 1],
      ])
    );

    act(() => result.current.togglePriority(Priority.High));
    expect(result.current.applyFilters([unknown, unset])).toEqual([]);
  });

  test("clears every filter category independently", () => {
    const { result } = renderHook(() =>
      useTableFilters({ items: [], currentUserId: "me" })
    );

    act(() => {
      result.current.toggleAssignToMe();
      result.current.toggleStatus(DocumentStatus.Draft);
      result.current.togglePriority(Priority.High);
      result.current.setDateFilter({
        field: DateFilterField.CreatedAt,
        preset: DatePreset.Last7d,
      });
      result.current.toggleTag("tag-1");
      result.current.toggleFavoritesOnly();
    });
    for (const category of [
      "assignee",
      "status",
      "priority",
      "date",
      "hideCompleted",
      "favorites",
      "tags",
    ] as const) {
      act(() => result.current.clearCategoryFilter(category));
    }

    expect(result.current.filters).toEqual({
      assigneeIds: [],
      assignToMe: false,
      hideCompletedItems: false,
      favoritesOnly: false,
      statuses: [],
      priorities: [],
      date: null,
      tagIds: [],
    });
  });

  test("drops invalid persisted priorities and date enums", () => {
    seedFilters("test:invalid-filters", {
      priorities: [Priority.High, "INVALID_PRIORITY"],
      date: { field: "WRONG_FIELD", preset: "WRONG_PRESET" },
    });

    const { result } = renderHook(() =>
      useTableFilters({ items: [], persistenceKey: "test:invalid-filters" })
    );

    expect(result.current.filters.priorities).toEqual([Priority.High]);
    expect(result.current.filters.date).toBeNull();
  });
});

function storedFilters(): TableFilters {
  return JSON.parse(
    localStorage.getItem("test:filters:remembered-view") ?? "{}"
  ).filters;
}
