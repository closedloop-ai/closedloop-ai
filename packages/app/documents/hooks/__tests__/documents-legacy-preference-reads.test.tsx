import { DocumentStatus } from "@repo/api/src/types/document";
import { artifactListPersistenceKey } from "@repo/app/artifacts/components/artifact-list-model";
import {
  DOCUMENTS_INDEX_PAGE_SIZE_KEY,
  DOCUMENTS_INDEX_STORAGE_KEY,
} from "@repo/app/documents/components/index/documents-index-keys";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import {
  ARTIFACT_LIST_DOCUMENTS_VIEW,
  useArtifactListRememberedView,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import {
  ORG_SCOPED_TABLE_VIEW_STATE_FEATURE_FLAG_KEY,
  TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import { orgScopedViewStateKey } from "@repo/app/shared/lib/org-scoped-view-state-key";
import { ownRecordKey } from "@repo/app/shared/remembered-view/remembered-view-record-key";
import {
  contractProviders,
  userScopedKey,
} from "@repo/app/shared/remembered-view/testing/contract-providers";
import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useDocumentsIndexPaging } from "../use-documents-index-paging";
import { useGroupBy } from "../use-group-by";
import { useTableFilters } from "../use-table-filters";

const IDENTITY = { orgId: "org_a", userId: "user_a" };
const FILTERS_KEY = "table:filters:my-tasks";
const OTHER_FILTERS_KEY = "table:filters:other";
const GROUP_BY_KEY = "my-tasks:group-by";
const OTHER_GROUP_BY_KEY = "other:group-by";
const SAVED_AT_LONG_AGO = Date.UTC(2026, 0, 1);

const SignedIn = withIdentity([]);

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe("ISS-14571 Documents table filters stored before the remembered view", () => {
  it("restores filters kept only in the legacy envelope", () => {
    storeEnvelope(FILTERS_KEY, { statuses: [DocumentStatus.Draft] });

    expect(mountFilters(FILTERS_KEY).statuses).toEqual([DocumentStatus.Draft]);
  });

  it("keeps the record's filters over the legacy ones", () => {
    storeRecord(FILTERS_KEY, {
      filters: { statuses: [DocumentStatus.InReview] },
    });
    storeEnvelope(FILTERS_KEY, { statuses: [DocumentStatus.Draft] });
    storeEnvelope(OTHER_FILTERS_KEY, { statuses: [DocumentStatus.Draft] });

    expect(mountFilters(FILTERS_KEY).statuses).toEqual([
      DocumentStatus.InReview,
    ]);
    expect(mountFilters(OTHER_FILTERS_KEY).statuses).toEqual([
      DocumentStatus.Draft,
    ]);
  });

  it("opens malformed legacy filters on the defaults and never writes them", () => {
    const fresh = mountFilters("table:filters:fresh");
    const legacy = storeEnvelope(FILTERS_KEY, "not-filters");
    storeEnvelope(OTHER_FILTERS_KEY, { statuses: [DocumentStatus.Draft] });

    expect(mountFilters(FILTERS_KEY)).toEqual(fresh);
    expect(mountFilters(OTHER_FILTERS_KEY).statuses).toEqual([
      DocumentStatus.Draft,
    ]);
    expect(localStorage.getItem(recordKey(FILTERS_KEY))).toBeNull();
    expect(localStorage.getItem(FILTERS_KEY)).toBe(legacy);
  });
});

describe("ISS-14571 Documents group-by stored before the remembered view", () => {
  it.each([
    ["the legacy boolean", "true", GroupByMode.Status],
    ["a mode", JSON.stringify(GroupByMode.Priority), GroupByMode.Priority],
  ])("reads %s kept only under the legacy key", (_case, raw, expected) => {
    localStorage.setItem(GROUP_BY_KEY, raw);

    expect(mountGroupBy(GROUP_BY_KEY)).toBe(expected);
  });

  it("keeps the record's grouping over the legacy one", () => {
    storeRecord(GROUP_BY_KEY, { groupBy: GroupByMode.Assignee });
    localStorage.setItem(GROUP_BY_KEY, JSON.stringify(GroupByMode.Priority));
    localStorage.setItem(
      OTHER_GROUP_BY_KEY,
      JSON.stringify(GroupByMode.Priority)
    );

    expect(mountGroupBy(GROUP_BY_KEY)).toBe(GroupByMode.Assignee);
    expect(mountGroupBy(OTHER_GROUP_BY_KEY)).toBe(GroupByMode.Priority);
  });

  it.each(["false", JSON.stringify("bogus")])(
    "opens a malformed legacy grouping (%s) on none and never writes it",
    (raw) => {
      localStorage.setItem(GROUP_BY_KEY, raw);
      localStorage.setItem(OTHER_GROUP_BY_KEY, "true");

      expect(mountGroupBy(GROUP_BY_KEY)).toBe(GroupByMode.None);
      expect(mountGroupBy(OTHER_GROUP_BY_KEY)).toBe(GroupByMode.Status);
      expect(localStorage.getItem(recordKey(GROUP_BY_KEY))).toBeNull();
      expect(localStorage.getItem(GROUP_BY_KEY)).toBe(raw);
    }
  );
});

describe("ISS-14571 Reset view and a legacy value", () => {
  it("keeps a grouping Reset cleared over the legacy one on the next load", () => {
    localStorage.setItem(GROUP_BY_KEY, "true");
    const first = renderHook(() => useGroupBy(GROUP_BY_KEY), {
      wrapper: SignedIn,
    });
    expect(first.result.current.groupBy).toBe(GroupByMode.Status);

    act(() => first.result.current.resetGroupBy());
    expect(first.result.current.groupBy).toBe(GroupByMode.None);
    first.unmount();

    expect(mountGroupBy(GROUP_BY_KEY)).toBe(GroupByMode.None);
    expect(localStorage.getItem(GROUP_BY_KEY)).toBe("true");
  });
});

describe("ISS-14571 Documents rows per page kept by the paged read", () => {
  const ORG_SCOPED = withIdentity([
    ORG_SCOPED_TABLE_VIEW_STATE_FEATURE_FLAG_KEY,
    TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY,
  ]);
  const orgScoped = (key: string) =>
    orgScopedViewStateKey(key, IDENTITY.userId, IDENTITY.orgId) ?? "";
  const LEGACY_PAGE_SIZE_KEY = orgScoped(DOCUMENTS_INDEX_PAGE_SIZE_KEY);
  const LEGACY_PREFERENCE_KEY =
    artifactListPersistenceKey(orgScoped(DOCUMENTS_INDEX_STORAGE_KEY)) ?? "";
  const RECORD_KEY = ownRecordKey(
    orgScoped(
      `${ARTIFACT_LIST_DOCUMENTS_VIEW.keyPrefix}${DOCUMENTS_INDEX_STORAGE_KEY}`
    )
  );

  function mountPaging() {
    return renderHook(
      () => {
        const binding = {
          declaration: ARTIFACT_LIST_DOCUMENTS_VIEW,
          legacyPageSizeKey: LEGACY_PAGE_SIZE_KEY,
          legacyPreferenceKey: LEGACY_PREFERENCE_KEY,
          rememberedViewKey: DOCUMENTS_INDEX_STORAGE_KEY,
        };
        const remembered = useArtifactListRememberedView(binding);
        const paging = useDocumentsIndexPaging({
          identity: {
            sortBy: null,
            sortDir: "asc",
            viewKey: orgScoped(DOCUMENTS_INDEX_STORAGE_KEY),
          },
          remembered,
          scrollContainer: null,
        });
        const shell = useArtifactListRememberedView(binding);
        return { pageSize: paging.pageSize, shell: shell.value };
      },
      { wrapper: ORG_SCOPED }
    ).result.current;
  }

  it("reads at the size the paged read kept, and the shell agrees", () => {
    storeEnvelope(LEGACY_PAGE_SIZE_KEY, 100);

    const mounted = mountPaging();

    expect(mounted.pageSize).toBe(100);
    expect(mounted.shell.pageSize).toBe(100);
  });

  it("keeps the record's rows per page over the paged read's key", () => {
    localStorage.setItem(RECORD_KEY, JSON.stringify({ pageSize: 50 }));
    storeEnvelope(LEGACY_PAGE_SIZE_KEY, 100);
    storeEnvelope(`${LEGACY_PREFERENCE_KEY}:hide-completed`, true);

    const mounted = mountPaging();

    expect(mounted.pageSize).toBe(50);
    expect(mounted.shell.hideCompleted).toBe(true);
  });

  it("reads a malformed kept size at the default and never writes it", () => {
    storeEnvelope(LEGACY_PAGE_SIZE_KEY, 33);
    storeEnvelope(`${LEGACY_PREFERENCE_KEY}:hide-completed`, true);

    const mounted = mountPaging();

    expect(mounted.pageSize).toBe(DEFAULT_TABLE_PAGE_SIZE);
    expect(mounted.shell.hideCompleted).toBe(true);
    expect(localStorage.getItem(RECORD_KEY)).toBeNull();
  });
});

function withIdentity(flags: readonly string[]) {
  const Providers = contractProviders(flags);
  return function SignedInProviders({ children }: { children: ReactNode }) {
    return <Providers identity={IDENTITY}>{children}</Providers>;
  };
}

function mountFilters(key: string) {
  return renderHook(() => useTableFilters({ items: [], persistenceKey: key }), {
    wrapper: SignedIn,
  }).result.current.filters;
}

function mountGroupBy(key: string) {
  return renderHook(() => useGroupBy(key), { wrapper: SignedIn }).result.current
    .groupBy;
}

function recordKey(key: string): string {
  return ownRecordKey(userScopedKey(key, IDENTITY));
}

function storeRecord(key: string, record: Record<string, unknown>) {
  localStorage.setItem(recordKey(key), JSON.stringify(record));
}

function storeEnvelope(key: string, data: unknown): string {
  const bytes = JSON.stringify({ data, savedAt: SAVED_AT_LONG_AGO });
  localStorage.setItem(key, bytes);
  return bytes;
}
