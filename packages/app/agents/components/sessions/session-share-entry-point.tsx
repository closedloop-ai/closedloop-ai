"use client";

import type { ShareAudience } from "@repo/app/shared/lib/share-audience";
import { SessionUploadState } from "@repo/app/shared/lib/upload-state";
import { Button } from "@repo/design-system/components/ui/button";
import { cn } from "@repo/design-system/lib/utils";
import { Share2Icon } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import {
  SessionShareReviewSheet,
  type SessionShareReviewSheetCopy,
  type ShareDataPreviewItem,
} from "./session-share-review-sheet";

export const SessionShareAvailability = {
  Available: "available",
  AlreadyShared: "already-shared",
  PolicyUploads: "policy-uploads",
} as const;
export type SessionShareAvailability =
  (typeof SessionShareAvailability)[keyof typeof SessionShareAvailability];

export type SessionShareUnavailableReason = Exclude<
  SessionShareAvailability,
  typeof SessionShareAvailability.Available
>;

export function resolveSessionShareAvailability({
  uploadState,
  policyUploadsSession,
}: {
  uploadState: SessionUploadState;
  policyUploadsSession: boolean;
}): SessionShareAvailability {
  if (policyUploadsSession) {
    return SessionShareAvailability.PolicyUploads;
  }
  return uploadState === SessionUploadState.LocalOnly
    ? SessionShareAvailability.Available
    : SessionShareAvailability.AlreadyShared;
}

export type SessionShareEntryPointCopy = {
  triggerLabel: string;
  sheet: SessionShareReviewSheetCopy;
  unavailableNote?: Partial<Record<SessionShareUnavailableReason, string>>;
};

export type SessionShareEntryPointProps = {
  availability: SessionShareAvailability;
  copy: SessionShareEntryPointCopy;
  previewItems: readonly ShareDataPreviewItem[];
  onConfirm: (audience: ShareAudience) => void;
  onCancel?: () => void;
  className?: string;
};

export function SessionShareEntryPoint({
  availability,
  copy,
  previewItems,
  onConfirm,
  onCancel,
  className,
}: Readonly<SessionShareEntryPointProps>) {
  const [open, setOpen] = useState(false);
  const [openedFor, setOpenedFor] = useState(availability);
  if (openedFor !== availability) {
    setOpenedFor(availability);
    setOpen(false);
  }
  const returnFocusRef = useRef<HTMLElement>(null);

  const note =
    availability === SessionShareAvailability.Available
      ? undefined
      : copy.unavailableNote?.[availability];

  return (
    <>
      {availability === SessionShareAvailability.Available ? (
        <Button
          className={className}
          data-testid="session-share-entry-point"
          onClick={() => setOpen(true)}
          ref={returnFocusRef as RefObject<HTMLButtonElement | null>}
          size="sm"
          type="button"
          variant="outline"
        >
          <Share2Icon aria-hidden="true" />
          {copy.triggerLabel}
        </Button>
      ) : null}
      {note ? (
        <p
          className={cn("text-muted-foreground text-xs", className)}
          data-availability={availability}
          data-testid="session-share-entry-point-note"
          ref={returnFocusRef as RefObject<HTMLParagraphElement | null>}
          tabIndex={-1}
        >
          {note}
        </p>
      ) : null}
      <SessionShareReviewSheet
        copy={copy.sheet}
        onCancel={() => {
          setOpen(false);
          onCancel?.();
        }}
        onConfirm={(audience) => {
          setOpen(false);
          onConfirm(audience);
        }}
        open={open && availability === SessionShareAvailability.Available}
        previewItems={previewItems}
        returnFocusRef={returnFocusRef}
      />
    </>
  );
}
