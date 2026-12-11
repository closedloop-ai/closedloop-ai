"use client";

import { ALLOWED_EXTENSIONS } from "@repo/api/src/types/attachment";
import type { CommentAttachmentDto } from "@repo/api/src/types/comment-thread-dto";
import { Button } from "@repo/design-system/components/ui/button";
import {
  CHIP_FOCUS_RING_CLASS,
  Chip,
} from "@repo/design-system/components/ui/chip";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@repo/design-system/components/ui/dialog";
import { toast } from "@repo/design-system/components/ui/sonner";
import { cn } from "@repo/design-system/lib/utils";
import { FileIcon, PaperclipIcon, XIcon } from "lucide-react";
import { type ReactNode, useCallback, useId, useRef, useState } from "react";
import { ATTACH_FILES_LABEL } from "../../lib/attach-files-label";
import { attachmentTooLargeMessage } from "../../lib/attachment-size-limit";
import { formatAttachmentSize } from "../../lib/format-attachment-size";
import { REMOVE_ATTACHMENT_LABEL } from "./comment-control-labels";
import type { CommentsPaneCallbacks } from "./comments-pane-contract";
import { openAttachmentActionKey } from "./comments-pane-model";
import type { SubmitWrite } from "./use-pending-submissions";

const NO_FILES: readonly File[] = [];
const NO_IDS: ReadonlySet<string> = new Set();

export function CommentAttachmentList({
  attachments,
  isPending,
  onOpen,
  previewUrl,
  submit,
}: Readonly<{
  attachments: readonly CommentAttachmentDto[] | undefined;
  isPending: (key: string) => boolean;
  onOpen: CommentsPaneCallbacks["onOpenAttachment"];
  previewUrl?: CommentsPaneCallbacks["attachmentPreviewUrl"];
  submit: SubmitWrite;
}>) {
  if (!attachments?.length) {
    return null;
  }
  return (
    <ul className="mt-1.5 flex flex-wrap gap-1" data-comment-control>
      {attachments.map((attachment) => {
        const key = openAttachmentActionKey(attachment.id);
        const src = previewUrl?.(attachment);
        return (
          <li
            className="flex min-w-0 max-w-full flex-col items-start gap-1"
            key={attachment.id}
          >
            {src ? (
              <AttachmentImagePreview name={attachment.name} src={src} />
            ) : null}
            {onOpen ? (
              <Chip asChild interactive variant="outline">
                <button
                  disabled={isPending(key)}
                  onClick={(event) => {
                    event.stopPropagation();
                    submit(key, () => onOpen(attachment), {
                      clearDraft: false,
                    });
                  }}
                  type="button"
                >
                  <AttachmentName
                    name={attachment.name}
                    size={attachment.size}
                  />
                </button>
              </Chip>
            ) : (
              <Chip variant="outline">
                <AttachmentName name={attachment.name} size={attachment.size} />
              </Chip>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function useComposerAttachments(enabled: boolean): {
  files: readonly File[];
  clear: (sent?: readonly File[]) => void;
  control: ReactNode;
  staged: ReactNode;
} {
  const added = useAddedFiles(enabled);
  return {
    files: added.files,
    clear: added.clear,
    control: added.control,
    staged:
      added.items.length > 0 ? (
        <RemovableAttachmentList items={added.items} />
      ) : null,
  };
}

export function useEditAttachments(
  existing: readonly CommentAttachmentDto[] | undefined,
  enabled: boolean
): {
  control: ReactNode;
  staged: ReactNode;
  edits: {
    attachments?: readonly File[];
    removedAttachmentIds?: readonly string[];
  };
} {
  const added = useAddedFiles(enabled);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(NO_IDS);
  const kept: RemovableItem[] = (enabled ? (existing ?? []) : [])
    .filter(({ id }) => !removed.has(id))
    .map(({ id, name, size }) => ({
      key: id,
      name,
      size,
      onRemove: () => setRemoved((current) => new Set(current).add(id)),
    }));
  const items = [...kept, ...added.items];
  return {
    control: added.control,
    staged: items.length > 0 ? <RemovableAttachmentList items={items} /> : null,
    edits: {
      ...(added.files.length > 0 ? { attachments: added.files } : {}),
      ...(removed.size > 0 ? { removedAttachmentIds: [...removed] } : {}),
    },
  };
}

type RemovableItem = {
  key: string;
  name: string;
  size: number | null;
  onRemove: () => void;
};

function useAddedFiles(enabled: boolean): {
  files: readonly File[];
  clear: (sent?: readonly File[]) => void;
  control: ReactNode;
  items: RemovableItem[];
} {
  const [files, setFiles] = useState<readonly File[]>(NO_FILES);
  if (!enabled) {
    return {
      files: NO_FILES,
      clear: () => undefined,
      control: null,
      items: [],
    };
  }
  return {
    files,
    clear: (sent) =>
      setFiles((current) => {
        if (!sent) {
          return NO_FILES;
        }
        const kept = current.filter((file) => !sent.includes(file));
        return kept.length === current.length ? current : kept;
      }),
    items: files.map((file, index) => ({
      key: `added-${index}`,
      name: file.name,
      size: file.size,
      onRemove: () =>
        setFiles((current) =>
          current.filter((_, position) => position !== index)
        ),
    })),
    control: (
      <AttachFilesControl
        onAdd={(picked) => {
          const tooLarge = picked.map(attachmentTooLargeMessage);
          const refusal = tooLarge.find((message) => message !== null);
          if (refusal) {
            toast.error(refusal);
          }
          const fitting = picked.filter((_, index) => !tooLarge[index]);
          setFiles((current) => [...current, ...fitting]);
        }}
      />
    ),
  };
}

function AttachFilesControl({
  onAdd,
}: Readonly<{ onAdd: (files: readonly File[]) => void }>) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        accept={ALLOWED_EXTENSIONS}
        className="hidden"
        multiple
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])];
          event.target.value = "";
          if (picked.length > 0) {
            onAdd(picked);
          }
        }}
        ref={inputRef}
        type="file"
      />
      <Button
        aria-label={ATTACH_FILES_LABEL}
        className="h-7 w-7"
        data-comment-control="true"
        onClick={() => inputRef.current?.click()}
        size="icon"
        title={ATTACH_FILES_LABEL}
        type="button"
        variant="ghost"
      >
        <PaperclipIcon aria-hidden className="h-3.5 w-3.5" />
      </Button>
    </>
  );
}

function RemovableAttachmentList({
  items,
}: Readonly<{ items: readonly RemovableItem[] }>) {
  const idPrefix = useId();
  return (
    <ul className="flex flex-wrap gap-1">
      {items.map((item) => {
        const nameId = `${idPrefix}-${item.key}`;
        return (
          <li className="min-w-0 max-w-full" key={item.key}>
            <Chip className="pr-0" variant="outline">
              <AttachmentName id={nameId} name={item.name} size={item.size} />
              <Button
                aria-describedby={nameId}
                aria-label={REMOVE_ATTACHMENT_LABEL}
                className="size-6 rounded-full"
                onClick={item.onRemove}
                size="icon"
                title={REMOVE_ATTACHMENT_LABEL}
                type="button"
                variant="ghost"
              >
                <XIcon aria-hidden className="size-3.5" />
              </Button>
            </Chip>
          </li>
        );
      })}
    </ul>
  );
}

function AttachmentName({
  id,
  name,
  size,
}: Readonly<{ id?: string; name: string; size: number | null }>) {
  return (
    <>
      <FileIcon aria-hidden />
      <span className="truncate" id={id}>
        {name}
      </span>
      {size === null ? null : (
        <span className="shrink-0 font-normal text-muted-foreground">
          {formatAttachmentSize(size)}
        </span>
      )}
    </>
  );
}

function AttachmentImagePreview({
  name,
  src,
}: Readonly<{ name: string; src: string }>) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const watchFailure = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image) {
        return;
      }
      const fail = () => setFailedSrc(src);
      image.addEventListener("error", fail);
      return () => image.removeEventListener("error", fail);
    },
    [src]
  );
  if (failedSrc === src) {
    return null;
  }
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          className={cn(
            "block max-w-full overflow-hidden rounded-md border",
            CHIP_FOCUS_RING_CLASS
          )}
          type="button"
        >
          <img
            alt={name}
            className="block h-auto max-h-40 w-auto max-w-full object-contain"
            height={160}
            ref={watchFailure}
            src={src}
            width={320}
          />
        </button>
      </DialogTrigger>
      <DialogContent
        className="grid-rows-[auto_minmax(0,1fr)]"
        data-comment-control
        size="large"
      >
        <DialogTitle className="truncate pr-8 text-base">{name}</DialogTitle>
        <img
          alt={name}
          className="size-full min-h-0 object-contain"
          height={680}
          ref={watchFailure}
          src={src}
          width={900}
        />
      </DialogContent>
    </Dialog>
  );
}
