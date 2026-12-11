import type { DocumentDetail } from "@repo/api/src/types/document";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDocumentContent } from "../use-document-content";

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ post: mocks.post }),
}));

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { info: vi.fn(), success: vi.fn() },
}));

const VERSION_CONTENT = "# Version 3";
const VERSIONS_PATH = "/documents/doc-1/versions";
const LIVE_DRAFT_RESET_PATH = "/documents/doc-1/live-draft/reset";

function artifact(content = VERSION_CONTENT): DocumentDetail {
  return {
    id: "doc-1",
    slug: "PRD-1",
    latestVersion: 4,
    version: { content, version: 3 },
  } as DocumentDetail;
}

function mount(isLatestVersion: boolean, content = VERSION_CONTENT) {
  const { result } = renderHook(
    () =>
      useDocumentContent({
        artifact: artifact(content),
        isLatestVersion,
      }),
    { wrapper: createWrapperWithClient(createTestQueryClient()) }
  );
  return { result };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.post.mockResolvedValue({
    ...artifact(),
    version: { content: "published", version: 5 },
  });
});

describe("restoreVersion", () => {
  it("resets the live draft on the server for the latest version", async () => {
    const { result } = mount(true);

    act(() => result.current.restoreVersion());

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith(LIVE_DRAFT_RESET_PATH, {})
    );
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it("publishes a historical version with reset-room=true", async () => {
    const { result } = mount(false);

    act(() => result.current.restoreVersion());

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith(
        `${VERSIONS_PATH}?reset-room=true`,
        { content: VERSION_CONTENT }
      )
    );
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
  });
});

describe("hasUnsavedChanges", () => {
  const GENERATED = "* First\n* Second\n";
  const EDITOR_COPY = "- First\n- Second";

  it("stays false when the editor reports its own copy of the published body", () => {
    const { result } = mount(true, GENERATED);

    act(() => result.current.updateContent(EDITOR_COPY));

    expect(result.current.hasUnsavedChanges).toBe(false);
  });

  it("turns true on a real edit", () => {
    const { result } = mount(true, GENERATED);

    act(() => result.current.updateContent(`${EDITOR_COPY}\n- Third`));

    expect(result.current.hasUnsavedChanges).toBe(true);
  });
});
