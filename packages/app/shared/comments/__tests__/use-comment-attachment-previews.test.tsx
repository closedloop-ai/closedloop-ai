import {
  InlineImageResolveSkipReason,
  type ResolvedInlineImage,
} from "@repo/api/src/types/attachment";
import type { ResolvedCommentAttachmentImages } from "@repo/api/src/types/comment-attachment-transfer";
import type {
  CommentAttachmentDto,
  CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeThread } from "../../components/comments/comments-pane.fixtures";
import { createTestQueryClient } from "../../test-utils";
import {
  previewEntries,
  previewRefreshDelay,
  previewsOf,
  useCommentAttachmentPreviews,
} from "../use-comment-attachment-previews";
import {
  ARTIFACT_ID,
  fakeCommentsSource,
  imageAttachment,
  withImage,
} from "./comments-test-source";

describe("useCommentAttachmentPreviews", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps every resolved preview while a newly added image resolves, and resolves only the new one", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    vi.setSystemTime(NOW);
    const first = imageAttachment("0190a1b2-c3d4-7e5f-8a9b-00000000000a");
    const second = imageAttachment("0190a1b2-c3d4-7e5f-8a9b-00000000000b");
    const source = fakeCommentsSource();
    source.resolveAttachmentImages
      .mockResolvedValueOnce(response([resolved(first.id, NOW + HOUR_MS)]))
      .mockReturnValueOnce(new Promise(() => undefined));
    const queryClient = createTestQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result, rerender } = renderHook(
      ({ threads }: { threads: readonly CommentThreadDto[] }) =>
        useCommentAttachmentPreviews({
          artifactId: ARTIFACT_ID,
          dataSource: source,
          enabled: true,
          threads,
        }),
      { wrapper, initialProps: { threads: [imageThread(first)] } }
    );
    await vi.waitFor(() => expect(result.current(first)).toBe(urlOf(first.id)));

    rerender({ threads: [imageThread(first), imageThread(second)] });

    await vi.waitFor(() =>
      expect(source.resolveAttachmentImages).toHaveBeenCalledTimes(2)
    );
    expect(source.resolveAttachmentImages).toHaveBeenLastCalledWith(
      ARTIFACT_ID,
      [second.id]
    );
    expect(result.current(first)).toBe(urlOf(first.id));
  });

  it("keeps the previews it holds when resolving a newly added image fails", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    vi.setSystemTime(NOW);
    const first = imageAttachment("0190a1b2-c3d4-7e5f-8a9b-00000000000a");
    const second = imageAttachment("0190a1b2-c3d4-7e5f-8a9b-00000000000b");
    const source = fakeCommentsSource();
    source.resolveAttachmentImages
      .mockResolvedValueOnce(response([resolved(first.id, NOW + HOUR_MS)]))
      .mockRejectedValueOnce(new Error("unavailable"));
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result, rerender } = renderHook(
      ({ threads }: { threads: readonly CommentThreadDto[] }) =>
        useCommentAttachmentPreviews({
          artifactId: ARTIFACT_ID,
          dataSource: source,
          enabled: true,
          threads,
        }),
      { wrapper, initialProps: { threads: [imageThread(first)] } }
    );
    await vi.waitFor(() => expect(result.current(first)).toBe(urlOf(first.id)));

    rerender({ threads: [imageThread(first), imageThread(second)] });
    await vi.waitFor(() =>
      expect(source.resolveAttachmentImages).toHaveBeenCalledTimes(2)
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(result.current(first)).toBe(urlOf(first.id));
    expect(result.current(second)).toBeUndefined();
    queryClient.clear();
  });

  it("resolves nothing while its caller holds reads back", () => {
    const image = imageAttachment("0190a1b2-c3d4-7e5f-8a9b-00000000000a");
    const source = fakeCommentsSource();
    const queryClient = createTestQueryClient();
    const { result } = renderHook(
      () =>
        useCommentAttachmentPreviews({
          artifactId: ARTIFACT_ID,
          dataSource: source,
          enabled: false,
          threads: [imageThread(image)],
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        ),
      }
    );

    expect(result.current(image)).toBeUndefined();
    expect(source.resolveAttachmentImages).not.toHaveBeenCalled();
  });

  it("re-resolves previews five minutes before they expire, not when another pane mounts sooner", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    vi.setSystemTime(NOW);
    const image = imageAttachment("0190a1b2-c3d4-7e5f-8a9b-00000000000a");
    const source = fakeCommentsSource();
    source.resolveAttachmentImages
      .mockResolvedValueOnce(
        response([resolved(image.id, NOW + 20 * MINUTE_MS)])
      )
      .mockResolvedValueOnce(
        response([resolved(image.id, NOW + 80 * MINUTE_MS)])
      );
    const queryClient = createTestQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const renderPreviews = () =>
      renderHook(
        () =>
          useCommentAttachmentPreviews({
            artifactId: ARTIFACT_ID,
            dataSource: source,
            enabled: true,
            threads: [imageThread(image)],
          }),
        { wrapper }
      );
    const { result } = renderPreviews();
    await vi.waitFor(() => expect(result.current(image)).toBe(urlOf(image.id)));

    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
    const secondPane = renderPreviews();
    await vi.advanceTimersByTimeAsync(0);
    expect(source.resolveAttachmentImages).toHaveBeenCalledTimes(1);
    secondPane.unmount();

    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS);
    await vi.waitFor(() =>
      expect(source.resolveAttachmentImages).toHaveBeenCalledTimes(2)
    );
  });

  it("retries a preview whose signing failed instead of holding the empty result", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    vi.setSystemTime(NOW);
    const image = imageAttachment("0190a1b2-c3d4-7e5f-8a9b-00000000000a");
    const source = fakeCommentsSource();
    source.resolveAttachmentImages
      .mockResolvedValueOnce(
        response(
          [],
          [
            {
              attachmentId: image.id,
              reason: InlineImageResolveSkipReason.SigningFailed,
            },
          ]
        )
      )
      .mockResolvedValueOnce(response([resolved(image.id, NOW + HOUR_MS)]));
    const { result } = renderPreviewsHook(source, [imageThread(image)]);
    await vi.waitFor(() =>
      expect(source.resolveAttachmentImages).toHaveBeenCalledTimes(1)
    );
    expect(result.current(image)).toBeUndefined();

    await vi.advanceTimersByTimeAsync(MINUTE_MS);

    await vi.waitFor(() => expect(result.current(image)).toBe(urlOf(image.id)));
    expect(source.resolveAttachmentImages).toHaveBeenCalledTimes(2);
  });

  it("stops refreshing once a refresh fails, keeping the preview it has", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    vi.setSystemTime(NOW);
    const image = imageAttachment("0190a1b2-c3d4-7e5f-8a9b-00000000000a");
    const source = fakeCommentsSource();
    source.resolveAttachmentImages
      .mockResolvedValueOnce(
        response([resolved(image.id, NOW + 20 * MINUTE_MS)])
      )
      .mockRejectedValue(new Error("forbidden"));
    const { result } = renderPreviewsHook(source, [imageThread(image)]);
    await vi.waitFor(() => expect(result.current(image)).toBe(urlOf(image.id)));

    await vi.advanceTimersByTimeAsync(15 * MINUTE_MS);
    await vi.waitFor(() =>
      expect(source.resolveAttachmentImages).toHaveBeenCalledTimes(2)
    );
    await vi.advanceTimersByTimeAsync(HOUR_MS);

    expect(source.resolveAttachmentImages).toHaveBeenCalledTimes(2);
    expect(result.current(image)).toBe(urlOf(image.id));
  });

  it("refreshes five minutes before the earliest preview expires, and never for none", () => {
    const previews = previewsOf(
      previewEntries(
        response([
          resolved("0190a1b2-c3d4-7e5f-8a9b-00000000000a", NOW + HOUR_MS),
          resolved(
            "0190a1b2-c3d4-7e5f-8a9b-00000000000b",
            NOW + 20 * MINUTE_MS
          ),
        ]),
        new Map(),
        NOW
      )
    );

    expect(previewRefreshDelay(previews, NOW)).toBe(15 * MINUTE_MS);
    expect(previewRefreshDelay(previews, NOW + 20 * MINUTE_MS)).toBe(30 * 1000);
    expect(previewRefreshDelay(previewsOf(new Map()), NOW)).toBe(
      Number.POSITIVE_INFINITY
    );
  });
});

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

function urlOf(attachmentId: string): string {
  return `https://files.example/${attachmentId}`;
}

function resolved(
  attachmentId: string,
  expiresAt: number
): ResolvedInlineImage {
  return {
    attachmentId,
    url: urlOf(attachmentId),
    filename: `${attachmentId}.png`,
    mimeType: "image/png",
    sizeBytes: 1,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

function imageThread(attachment: CommentAttachmentDto): CommentThreadDto {
  return withImage(
    makeThread({ id: `thread-${attachment.id}`, artifactId: ARTIFACT_ID }),
    attachment
  );
}

function response(
  images: ResolvedInlineImage[],
  skipped: ResolvedCommentAttachmentImages["skipped"] = []
): ResolvedCommentAttachmentImages {
  return { images, skipped };
}

function renderPreviewsHook(
  source: ReturnType<typeof fakeCommentsSource>,
  threads: readonly CommentThreadDto[]
) {
  const queryClient = createTestQueryClient();
  return renderHook(
    () =>
      useCommentAttachmentPreviews({
        artifactId: ARTIFACT_ID,
        dataSource: source,
        enabled: true,
        threads,
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    }
  );
}
