import type { RichTextEditorProps, TiptapEditor } from "@repo/rich-text";
import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockUploadMutateAsync = vi.fn();
const mockUploadReset = vi.fn();
const mockResolveMutateAsync = vi.fn();
const mockRichTextEditor = vi.fn((_props: RichTextEditorProps) => null);
const mockToastError = vi.fn();

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: {
    error: (message: string) => mockToastError(message),
  },
}));

vi.mock("@repo/rich-text", () => ({
  RichTextEditor: (props: RichTextEditorProps) => mockRichTextEditor(props),
}));

vi.mock("../../hooks/use-attachments", () => ({
  useResolveInlineImages: () => ({ mutateAsync: mockResolveMutateAsync }),
  useUploadInlineImage: () => ({
    mutateAsync: mockUploadMutateAsync,
    reset: mockUploadReset,
  }),
}));

const docSyncProbe = vi.hoisted(() => ({
  state: undefined as { room: { provider: object } | null } | undefined,
  isSynced: false,
  extension: { name: "docSyncCollaboration" },
}));

vi.mock("@repo/collaboration/client/doc-sync-room", () => ({
  useDocSyncRoom: () => docSyncProbe.state,
  useDocSyncIsSynced: () => docSyncProbe.isSynced,
}));

vi.mock("@repo/collaboration/client/doc-sync-extension", () => ({
  useDocSyncExtension: () =>
    docSyncProbe.state?.room ? docSyncProbe.extension : null,
}));

import { RichTextEditorHost } from "../rich-text-editor-host";

function createEditor(): TiptapEditor {
  const editor = {} as TiptapEditor;
  act(() => latestRichTextProps().onEditorReady?.(editor));
  return editor;
}

function latestRichTextProps() {
  const props = mockRichTextEditor.mock.calls.at(-1)?.[0];
  if (!props) {
    throw new Error("RichTextEditor was not rendered");
  }
  return props;
}

describe("RichTextEditorHost inline image options", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    docSyncProbe.state = undefined;
  });

  it("passes enabled upload and resolver ports for a saved document", async () => {
    mockResolveMutateAsync.mockResolvedValue({ images: [] });
    mockUploadMutateAsync.mockResolvedValue({
      src: "attachment://00000000-0000-4000-8000-000000000001",
    });

    render(
      <RichTextEditorHost
        documentId="doc-1"
        editorUsesRoomContent={false}
        onChange={() => undefined}
        value="![diagram](attachment://00000000-0000-4000-8000-000000000001)"
      />
    );

    const props = latestRichTextProps();
    expect(props.inlineImagesEnabled).toBe(true);
    await expect(
      props.resolveInlineImages?.(["00000000-0000-4000-8000-000000000001"])
    ).resolves.toEqual({ images: [] });
    const file = new File(["image"], "diagram.png", { type: "image/png" });
    await expect(props.uploadInlineImage?.(file)).resolves.toEqual({
      src: "attachment://00000000-0000-4000-8000-000000000001",
    });
    expect(mockResolveMutateAsync).toHaveBeenCalledWith([
      "00000000-0000-4000-8000-000000000001",
    ]);
    expect(mockUploadMutateAsync).toHaveBeenCalledWith(file);
  });

  it("resets the upload mutation before showing upload errors", () => {
    render(
      <RichTextEditorHost
        documentId="doc-1"
        editorUsesRoomContent={false}
        onChange={() => undefined}
        value=""
      />
    );

    latestRichTextProps().onInlineImageUploadError?.("Image upload failed");

    expect(mockUploadReset).toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith("Image upload failed");
  });
});

describe("RichTextEditorHost on doc-sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    docSyncProbe.state = { room: { provider: {} } };
    docSyncProbe.isSynced = false;
  });

  it("fills the collaboration slot from the doc-sync room", () => {
    render(
      <RichTextEditorHost
        documentId="doc-1"
        editorUsesRoomContent
        onChange={() => undefined}
        value=""
      />
    );

    const props = latestRichTextProps();
    expect(props.collaborationExtension).toBe(docSyncProbe.extension);
  });

  it("renders no editor while the room connects", () => {
    docSyncProbe.state = { room: null };
    render(
      <RichTextEditorHost
        documentId="doc-1"
        editorUsesRoomContent
        onChange={() => undefined}
        value=""
      />
    );

    expect(mockRichTextEditor).not.toHaveBeenCalled();
  });

  it("signals content-ready once per room after the first sync", () => {
    const onContentReady = vi.fn();
    const view = render(
      <RichTextEditorHost
        documentId="doc-1"
        editorUsesRoomContent
        onChange={() => undefined}
        onContentReady={() => onContentReady()}
        value=""
      />
    );
    expect(onContentReady).not.toHaveBeenCalled();

    docSyncProbe.isSynced = true;
    const rerender = () =>
      view.rerender(
        <RichTextEditorHost
          documentId="doc-1"
          editorUsesRoomContent
          onChange={() => undefined}
          onContentReady={() => onContentReady()}
          value=""
        />
      );
    rerender();
    createEditor();
    rerender();
    rerender();
    expect(onContentReady).toHaveBeenCalledTimes(1);

    docSyncProbe.state = { room: { provider: {} } };
    rerender();
    createEditor();
    expect(onContentReady).toHaveBeenCalledTimes(2);
  });

  it("signals content-ready only once the editor exists, though the room synced first", () => {
    docSyncProbe.isSynced = true;
    const onContentReady = vi.fn();
    const onEditorReady = vi.fn();
    render(
      <RichTextEditorHost
        documentId="doc-1"
        editorUsesRoomContent
        onChange={() => undefined}
        onContentReady={onContentReady}
        onEditorReady={onEditorReady}
        value=""
      />
    );
    expect(onContentReady).not.toHaveBeenCalled();

    const editor = createEditor();
    expect(onEditorReady).toHaveBeenCalledWith(editor);
    expect(onContentReady).toHaveBeenCalledTimes(1);
    expect(onEditorReady.mock.invocationCallOrder[0]).toBeLessThan(
      onContentReady.mock.invocationCallOrder[0]
    );
  });

  it("keeps a historical version on the plain editor", () => {
    render(
      <RichTextEditorHost
        documentId="doc-1"
        editorUsesRoomContent={false}
        onChange={() => undefined}
        value="# v1"
      />
    );

    expect(latestRichTextProps().collaborationExtension).toBeUndefined();
  });
});
