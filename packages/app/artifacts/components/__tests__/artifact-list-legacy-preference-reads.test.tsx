// @vitest-environment jsdom

import { artifactListPersistenceKey } from "@repo/app/artifacts/components/artifact-list-model";
import { artifactListContractHarness } from "@repo/app/artifacts/test-fixtures/artifact-list-remembered-view-harness";
import { DOCUMENTS_INDEX_STORAGE_KEY } from "@repo/app/documents/components/index/documents-index-keys";
import {
  ARTIFACT_LIST_DOCUMENTS_VIEW,
  ARTIFACT_LIST_ISSUES_VIEW,
  type ArtifactListRememberedView,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import { useArtifactListShellState } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-state";
import { ownRecordKey } from "@repo/app/shared/remembered-view/remembered-view-record-key";
import {
  contractProviders,
  userScopedKey,
} from "@repo/app/shared/remembered-view/testing/contract-providers";
import { PageUrlNavigation } from "@repo/app/shared/test-fixtures/page-url-navigation";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const IDENTITY = { orgId: "org_a", userId: "user_a" };
const STORAGE_KEY = DOCUMENTS_INDEX_STORAGE_KEY;
const PERSISTENCE_KEY = artifactListPersistenceKey(STORAGE_KEY) ?? "";
const SAVED_AT_LONG_AGO = Date.UTC(2026, 0, 1);
const LEGACY_SUFFIX = {
  columnOrder: ":column-order",
  columnWidths: ":column-widths",
  columns: ":columns",
  dateRange: ":date-range",
  hideCompleted: ":hide-completed",
  leadingWidth: ":leading-width",
  metrics: ":metrics",
  pageSize: ":page-size",
  savedViews: ":saved-views",
} as const;
type PreferenceField = keyof typeof LEGACY_SUFFIX;
const PREFERENCE_FIELDS = Object.keys(LEGACY_SUFFIX) as PreferenceField[];

const Providers = contractProviders();

beforeEach(() => {
  globalThis.localStorage.clear();
  globalThis.window.history.replaceState({}, "", "/");
});

afterEach(() => {
  globalThis.localStorage.clear();
});

describe("ISS-14571: the Documents window kept before the remembered view", () => {
  it("opens on a window stored only under the legacy key", () => {
    storeLegacy(":date-range", "all");

    const shell = mountShell(ARTIFACT_LIST_DOCUMENTS_VIEW);

    expect(shell.rememberedView.value.dateRange).toBe("all");
    expect(shell.dateDimension.present && shell.dateDimension.range).toBe(
      "all"
    );
  });

  it("keeps the record's window over the legacy one", () => {
    storeRecord(ARTIFACT_LIST_DOCUMENTS_VIEW, { dateRange: "30d" });
    storeLegacy(":date-range", "all");
    storeLegacy(":hide-completed", true);

    const { value } = mountShell(ARTIFACT_LIST_DOCUMENTS_VIEW).rememberedView;

    expect(value.dateRange).toBe("30d");
    expect(value.hideCompleted).toBe(true);
  });

  it("opens a malformed legacy window on the default and never writes it", () => {
    const legacy = storeLegacy(":date-range", "forever");
    storeLegacy(":hide-completed", true);

    const shell = mountShell(ARTIFACT_LIST_DOCUMENTS_VIEW);

    expect(shell.rememberedView.value.dateRange).toBe(
      ARTIFACT_LIST_DOCUMENTS_VIEW.defaults.dateRange
    );
    expect(shell.rememberedView.value.hideCompleted).toBe(true);
    expect(readRecord(ARTIFACT_LIST_DOCUMENTS_VIEW)).toBeNull();
    expect(
      globalThis.localStorage.getItem(`${PERSISTENCE_KEY}:date-range`)
    ).toBe(legacy);
  });
});

describe.each([
  ["Documents", ARTIFACT_LIST_DOCUMENTS_VIEW],
  ["Issues", ARTIFACT_LIST_ISSUES_VIEW],
] as const)(
  "ISS-14571: %s list preferences kept before the remembered view",
  (_list, declaration) => {
    const harness = artifactListContractHarness(declaration, {
      dated: true,
      quickFilters: true,
    });

    it.each(PREFERENCE_FIELDS)(
      "reads %s stored only under its legacy key",
      (field) => {
        storeLegacy(LEGACY_SUFFIX[field], harness.samples[field]);

        const { value } = mountShell(declaration).rememberedView;

        expect(value[field]).toEqual(harness.samples[field]);
      }
    );

    it.each(PREFERENCE_FIELDS)(
      "keeps the record's %s over the legacy one",
      (field) => {
        const sibling = siblingOf(field);
        storeRecord(declaration, { [field]: harness.alternates[field] });
        storeLegacy(LEGACY_SUFFIX[field], harness.samples[field]);
        storeLegacy(LEGACY_SUFFIX[sibling], harness.samples[sibling]);

        const { value } = mountShell(declaration).rememberedView;

        expect(value[field]).toEqual(harness.alternates[field]);
        expect(value[sibling]).toEqual(harness.samples[sibling]);
      }
    );

    it.each(PREFERENCE_FIELDS)(
      "shows the default for a malformed legacy %s and never writes it",
      (field) => {
        const sibling = siblingOf(field);
        storeLegacy(LEGACY_SUFFIX[field], harness.corrupt[field]);
        storeLegacy(LEGACY_SUFFIX[sibling], harness.samples[sibling]);

        const { value } = mountShell(declaration).rememberedView;

        expect(value[field]).toEqual(declaration.defaults[field]);
        expect(value[sibling]).toEqual(harness.samples[sibling]);
        expect(readRecord(declaration)).toBeNull();
      }
    );

    it.each(
      PREFERENCE_FIELDS.filter((field) => declaration.fields[field].optionsMenu)
    )("keeps a Reset %s in the bare record over the legacy one", (field) => {
      storeRecord(declaration, {});
      storeBareRecord(declaration, { [field]: null });
      storeLegacy(LEGACY_SUFFIX[field], harness.samples[field]);

      const { value } = mountShell(declaration).rememberedView;

      expect(value[field]).toEqual(declaration.defaults[field]);
    });
  }
);

describe("ISS-14571: Documents rows per page kept by its paged read", () => {
  const LEGACY_PAGE_SIZE_KEY = "table:page-size:documents-index";

  it("reads the paged read's key before the list's own legacy key", () => {
    storeEnvelope(LEGACY_PAGE_SIZE_KEY, 100);
    storeLegacy(":page-size", 50);

    const { value } = mountShell(
      ARTIFACT_LIST_DOCUMENTS_VIEW,
      LEGACY_PAGE_SIZE_KEY
    ).rememberedView;

    expect(value.pageSize).toBe(100);
  });

  it("keeps the record's rows per page over both legacy keys", () => {
    storeRecord(ARTIFACT_LIST_DOCUMENTS_VIEW, { pageSize: 250 });
    storeEnvelope(LEGACY_PAGE_SIZE_KEY, 100);
    storeLegacy(":page-size", 50);
    storeLegacy(":hide-completed", true);

    const { value } = mountShell(
      ARTIFACT_LIST_DOCUMENTS_VIEW,
      LEGACY_PAGE_SIZE_KEY
    ).rememberedView;

    expect(value.pageSize).toBe(250);
    expect(value.hideCompleted).toBe(true);
  });

  it("shows the default for a malformed legacy rows per page and never writes it", () => {
    storeEnvelope(LEGACY_PAGE_SIZE_KEY, 33);
    storeLegacy(":hide-completed", true);

    const { value } = mountShell(
      ARTIFACT_LIST_DOCUMENTS_VIEW,
      LEGACY_PAGE_SIZE_KEY
    ).rememberedView;

    expect(value.pageSize).toBe(ARTIFACT_LIST_DOCUMENTS_VIEW.defaults.pageSize);
    expect(value.hideCompleted).toBe(true);
    expect(readRecord(ARTIFACT_LIST_DOCUMENTS_VIEW)).toBeNull();
  });
});

function mountShell(
  declaration: ArtifactListRememberedView,
  legacyPageSizeKey?: string
) {
  return renderHook(
    () =>
      useArtifactListShellState({
        configuredColumns: [],
        dateDimensionPresent: true,
        defaultGroupBy: "none",
        persistenceKey: PERSISTENCE_KEY,
        rememberedView: { declaration, key: STORAGE_KEY, legacyPageSizeKey },
        summaryMetricDefinitions: [],
      }),
    { wrapper: Wrapper }
  ).result.current;
}

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <Providers identity={IDENTITY}>
      <PageUrlNavigation>{children}</PageUrlNavigation>
    </Providers>
  );
}

function storeLegacy(suffix: string, data: unknown): string {
  return storeEnvelope(`${PERSISTENCE_KEY}${suffix}`, data);
}

function storeEnvelope(key: string, data: unknown): string {
  const bytes = JSON.stringify({ data, savedAt: SAVED_AT_LONG_AGO });
  globalThis.localStorage.setItem(key, bytes);
  return bytes;
}

function recordKey(declaration: ArtifactListRememberedView): string {
  return ownRecordKey(
    userScopedKey(`${declaration.keyPrefix}${STORAGE_KEY}`, IDENTITY)
  );
}

function storeRecord(
  declaration: ArtifactListRememberedView,
  record: Record<string, unknown>
) {
  globalThis.localStorage.setItem(
    recordKey(declaration),
    JSON.stringify(record)
  );
}

function readRecord(declaration: ArtifactListRememberedView): string | null {
  return globalThis.localStorage.getItem(recordKey(declaration));
}

function siblingOf(field: PreferenceField): PreferenceField {
  const at = PREFERENCE_FIELDS.indexOf(field);
  return PREFERENCE_FIELDS[(at + 1) % PREFERENCE_FIELDS.length];
}

function storeBareRecord(
  declaration: ArtifactListRememberedView,
  record: Record<string, unknown>
) {
  globalThis.localStorage.setItem(
    ownRecordKey(`${declaration.keyPrefix}${STORAGE_KEY}`),
    JSON.stringify(record)
  );
}
