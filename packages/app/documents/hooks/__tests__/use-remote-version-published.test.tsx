import type { DocumentDetail } from "@repo/api/src/types/document";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useRemoteVersionPublished } from "../use-remote-version-published";

const mocks = vi.hoisted(() => ({ toast: vi.fn() }));

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: (message: string) => mocks.toast(message),
}));

function documentAt(latestVersion: number): DocumentDetail {
  return {
    id: "doc-1",
    latestVersion,
    version: { content: `content v${latestVersion}`, version: latestVersion },
  } as DocumentDetail;
}

function publishV6() {
  const onVersionChange = vi.fn();
  const { result } = renderHook(() =>
    useRemoteVersionPublished({
      document: documentAt(5),
      currentVersion: 5,
      onVersionChange,
    })
  );
  act(() => result.current.handleRemoteVersionPublished(documentAt(6)));
  return { onVersionChange };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useRemoteVersionPublished", () => {
  it("advances to a newer version and announces it once", () => {
    const { onVersionChange } = publishV6();

    expect(onVersionChange).toHaveBeenCalledWith(6);
    expect(mocks.toast).toHaveBeenCalledTimes(1);
  });
});
