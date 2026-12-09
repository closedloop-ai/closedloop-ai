import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { act, renderHook } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { describe, expect, it } from "vitest";
import { useArtifactListPageSize } from "../artifact-list-page-size";
import type { ArtifactListPageSize } from "../artifact-list-remembered-view";

function renderTwoWriters({
  extendedLadder,
  stored,
}: {
  extendedLadder: boolean;
  stored: ArtifactListPageSize;
}) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: extendedLadder
          ? [TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY]
          : [],
      })}
    >
      {children}
    </FeatureFlagAdapterProvider>
  );
  return renderHook(
    ({ scopeKey }: { scopeKey: string }) => {
      const [record, setRecord] = useState<ArtifactListPageSize>(stored);
      const paged = useArtifactListPageSize({
        remembered: record,
        scopeKey,
        setRemembered: setRecord,
      });
      const footer = useArtifactListPageSize({
        remembered: record,
        scopeKey,
        setRemembered: setRecord,
      });
      return { footer, paged, record };
    },
    { initialProps: { scopeKey: "org-a" }, wrapper }
  );
}

describe("useArtifactListPageSize", () => {
  it("follows the latest remembered choice, whichever writer made it", () => {
    const { result } = renderTwoWriters({ extendedLadder: true, stored: 25 });
    act(() => result.current.paged.setPageSize(100));
    act(() => result.current.footer.setPageSize(50));

    expect(result.current.record).toBe(50);
    expect(result.current.paged.pageSize).toBe(50);
    expect(result.current.footer.pageSize).toBe(50);
  });

  it("keeps a choice made without the extended ladder for the visit only", () => {
    const { result } = renderTwoWriters({ extendedLadder: false, stored: 500 });
    act(() => result.current.footer.setPageSize(50));

    expect(result.current.footer.pageSize).toBe(50);
    expect(result.current.record).toBe(500);
    expect(result.current.paged.pageSize).toBe(100);
  });

  it("drops a visit-only choice when the record's scope changes", () => {
    const { result, rerender } = renderTwoWriters({
      extendedLadder: false,
      stored: 25,
    });
    act(() => result.current.paged.setPageSize(50));
    expect(result.current.paged.pageSize).toBe(50);

    rerender({ scopeKey: "org-b" });
    expect(result.current.paged.pageSize).toBe(25);
  });
});
