import {
  ALLOWED_EXTENSIONS,
  MAX_ATTACHMENT_FILE_SIZE_BYTES,
  MAX_MEDIA_FILE_SIZE_BYTES,
  MEDIA_MIME_TYPES,
} from "@repo/api/src/types/attachment";
import { formatAttachmentSize } from "@repo/app/shared/lib/format-attachment-size";
import { fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

const mockRequestUploadMutate = vi.fn();
const mockDeleteMutate = vi.fn();
const mockToastError = vi.fn();
const mockUploadToS3 = vi.fn();

vi.mock("@repo/app/documents/hooks/use-attachments", () => ({
  useRequestAttachmentUpload: () => ({ mutate: mockRequestUploadMutate }),
  useDeleteAttachment: () => ({ mutate: mockDeleteMutate }),
}));

vi.mock("@repo/app/shared/lib/s3-upload", () => ({
  uploadToS3: (...args: unknown[]) => mockUploadToS3(...args),
}));

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: {
    error: (message: string) => mockToastError(message),
  },
}));

import { AttachFilesButton } from "../attach-files-button";

function renderPicker() {
  const { container } = render(<AttachFilesButton documentId="document-1" />);
  return container.querySelector('input[type="file"]') as HTMLInputElement;
}

function selectFile(
  sizeBytes: number,
  mimeType = "application/pdf",
  filename = "report.pdf"
) {
  const input = renderPicker();
  const file = new File(["x"], filename, { type: mimeType });
  Object.defineProperty(file, "size", { value: sizeBytes });
  fireEvent.change(input, { target: { files: [file] } });
  return input;
}

describe("AttachFilesButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("onFileSelected takes a file that passes the size check, in place of the upload", () => {
    const onFileSelected = vi.fn();
    const { container } = render(
      <AttachFilesButton
        documentId="document-1"
        onFileSelected={onFileSelected}
      />
    );
    const input = container.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    const file = new File(["x"], "notes.md", { type: "text/markdown" });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onFileSelected).toHaveBeenCalledWith(file);
    expect(mockRequestUploadMutate).not.toHaveBeenCalled();
  });

  test("onFileSelected never sees a file over the size limit", () => {
    const onFileSelected = vi.fn();
    const { container } = render(
      <AttachFilesButton
        documentId="document-1"
        onFileSelected={onFileSelected}
      />
    );
    const input = container.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    const file = new File(["x"], "report.pdf", { type: "application/pdf" });
    Object.defineProperty(file, "size", {
      value: MAX_ATTACHMENT_FILE_SIZE_BYTES + 1,
    });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onFileSelected).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalled();
  });

  test("rejects a file larger than the max size before requesting an upload", () => {
    const valueSetter = vi.fn();
    const originalValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    );
    Object.defineProperty(HTMLInputElement.prototype, "value", {
      configurable: true,
      get: originalValue?.get,
      set: valueSetter,
    });

    try {
      selectFile(MAX_ATTACHMENT_FILE_SIZE_BYTES + 1);

      expect(mockToastError).toHaveBeenCalledWith(
        `Files must be ${formatAttachmentSize(MAX_ATTACHMENT_FILE_SIZE_BYTES)} or smaller`
      );
      expect(mockRequestUploadMutate).not.toHaveBeenCalled();
      expect(valueSetter).toHaveBeenCalledWith("");
    } finally {
      if (originalValue) {
        Object.defineProperty(
          HTMLInputElement.prototype,
          "value",
          originalValue
        );
      }
    }
  });

  test("requests an upload for a file within the max size", () => {
    selectFile(MAX_ATTACHMENT_FILE_SIZE_BYTES);

    expect(mockToastError).not.toHaveBeenCalled();
    expect(mockRequestUploadMutate).toHaveBeenCalledTimes(1);
  });

  test.each([...MEDIA_MIME_TYPES])(
    "requests an upload for a %s file far above the document ceiling",
    (mimeType) => {
      selectFile(MAX_ATTACHMENT_FILE_SIZE_BYTES + 1, mimeType, "capture.bin");

      expect(mockToastError).not.toHaveBeenCalled();
      expect(mockRequestUploadMutate).toHaveBeenCalledTimes(1);
      expect(mockRequestUploadMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          mimeType,
          sizeBytes: MAX_ATTACHMENT_FILE_SIZE_BYTES + 1,
        }),
        expect.anything()
      );
    }
  );

  test.each([...MEDIA_MIME_TYPES])(
    "rejects a %s file above the media ceiling and names that ceiling",
    (mimeType) => {
      selectFile(MAX_MEDIA_FILE_SIZE_BYTES + 1, mimeType, "capture.bin");

      expect(mockToastError).toHaveBeenCalledWith(
        `Video and audio files must be ${formatAttachmentSize(MAX_MEDIA_FILE_SIZE_BYTES)} or smaller`
      );
      expect(mockRequestUploadMutate).not.toHaveBeenCalled();
    }
  );

  test("offers every media extension in the picker alongside the documents", () => {
    const accept = renderPicker().getAttribute("accept") ?? "";
    const offered = accept.split(",");

    for (const extension of [".mov", ".mp4", ".mp3"]) {
      expect(offered).toContain(extension);
    }
    for (const extension of [".pdf", ".png", ".docx"]) {
      expect(offered).toContain(extension);
    }
    expect(accept).toBe(ALLOWED_EXTENSIONS);
  });
});
