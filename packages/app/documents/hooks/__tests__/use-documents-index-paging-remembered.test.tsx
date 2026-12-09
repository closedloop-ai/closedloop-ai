import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import {
  ARTIFACT_LIST_DOCUMENTS_VIEW,
  ARTIFACT_LIST_ISSUES_VIEW,
  type ArtifactListRememberedView,
  useArtifactListRememberedView,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  ORG_SCOPED_TABLE_VIEW_STATE_FEATURE_FLAG_KEY,
  TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import { orgScopedViewStateKey } from "@repo/app/shared/lib/org-scoped-view-state-key";
import { ownRecordKey } from "@repo/app/shared/remembered-view/remembered-view-record-key";
import {
  DEFAULT_TABLE_PAGE_SIZE,
  TABLE_PAGE_SIZE_OPTIONS_EXTENDED,
} from "@repo/design-system/components/ui/table-page-size-select";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocumentsIndexPaging } from "../use-documents-index-paging";

const USER_ID = "user-a";
const ORG_A = "org-a";
const ORG_B = "org-b";
const DOCUMENTS_KEY = "documents-index-artifacts";
const ISSUES_KEY = "issues-index";
const CHOSEN_PAGE_SIZE = TABLE_PAGE_SIZE_OPTIONS_EXTENDED[2];
const EIGHT_DAYS_MS = 8 * 24 * 60 * 60 * 1000;

function providers(orgId: string) {
  const auth = createStaticAuthAdapter({ orgId, userId: USER_ID });
  const flags = createStaticFeatureFlagAdapter({
    enabledFlags: [
      ORG_SCOPED_TABLE_VIEW_STATE_FEATURE_FLAG_KEY,
      TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY,
    ],
  });
  return ({ children }: { children: ReactNode }) => (
    <AuthAdapterProvider adapter={auth}>
      <FeatureFlagAdapterProvider adapter={flags}>
        {children}
      </FeatureFlagAdapterProvider>
    </AuthAdapterProvider>
  );
}

function mountPaging(
  declaration: ArtifactListRememberedView,
  key: string,
  orgId = ORG_A
) {
  return renderHook(
    () => {
      const remembered = useArtifactListRememberedView({
        declaration,
        legacyPreferenceKey: null,
        rememberedViewKey: key,
      });
      const paging = useDocumentsIndexPaging({
        identity: { sortBy: null, sortDir: "asc", viewKey: `${orgId}:${key}` },
        remembered,
        scrollContainer: null,
      });
      const shell = useArtifactListRememberedView({
        declaration,
        legacyPreferenceKey: null,
        rememberedViewKey: key,
      });
      return { paging, shellPageSize: shell.value.pageSize };
    },
    { wrapper: providers(orgId) }
  );
}

function storedPageSize(
  declaration: ArtifactListRememberedView,
  key: string,
  orgId: string
): unknown {
  const base = orgScopedViewStateKey(
    `${declaration.keyPrefix}${key}`,
    USER_ID,
    orgId
  );
  return JSON.parse(localStorage.getItem(ownRecordKey(base ?? "")) ?? "{}")
    .pageSize;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe.each([
  ["Documents", ARTIFACT_LIST_DOCUMENTS_VIEW, DOCUMENTS_KEY],
  ["Issues", ARTIFACT_LIST_ISSUES_VIEW, ISSUES_KEY],
] as const)(
  "%s rows per page on the remembered view",
  (_list, declaration, key) => {
    it("stores the choice in the list's record, the one the shell reads", () => {
      const first = mountPaging(declaration, key);
      expect(first.result.current.paging.pageSize).toBe(
        DEFAULT_TABLE_PAGE_SIZE
      );

      act(() => first.result.current.paging.onPageSizeChange(CHOSEN_PAGE_SIZE));

      expect(storedPageSize(declaration, key, ORG_A)).toBe(CHOSEN_PAGE_SIZE);
      expect(first.result.current.shellPageSize).toBe(CHOSEN_PAGE_SIZE);
      first.unmount();

      const reload = mountPaging(declaration, key);
      expect(reload.result.current.paging).toMatchObject({
        isPageSizeReady: true,
        pageSize: CHOSEN_PAGE_SIZE,
      });
    });

    it("still opens on the choice more than seven days after it was made", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-11-01T12:00:00.000Z"));
      const first = mountPaging(declaration, key);
      act(() => first.result.current.paging.onPageSizeChange(CHOSEN_PAGE_SIZE));
      first.unmount();

      vi.setSystemTime(Date.now() + EIGHT_DAYS_MS);
      const later = mountPaging(declaration, key);

      expect(later.result.current.paging.pageSize).toBe(CHOSEN_PAGE_SIZE);
    });

    it("keeps each organization's choice apart", () => {
      const inOrgA = mountPaging(declaration, key, ORG_A);
      act(() =>
        inOrgA.result.current.paging.onPageSizeChange(CHOSEN_PAGE_SIZE)
      );
      inOrgA.unmount();

      const inOrgB = mountPaging(declaration, key, ORG_B);
      expect(inOrgB.result.current.paging.pageSize).toBe(
        DEFAULT_TABLE_PAGE_SIZE
      );
      expect(storedPageSize(declaration, key, ORG_B)).toBeUndefined();
      inOrgB.unmount();

      const backInOrgA = mountPaging(declaration, key, ORG_A);
      expect(backInOrgA.result.current.paging.pageSize).toBe(CHOSEN_PAGE_SIZE);
    });
  }
);
