"use client";

import { ShareAudience } from "@repo/app/shared/lib/share-audience";
import { SessionUploadState } from "@repo/app/shared/lib/upload-state";
import { Button } from "@repo/design-system/components/ui/button";
import { Label } from "@repo/design-system/components/ui/label";
import {
  RadioGroup,
  RadioGroupItem,
} from "@repo/design-system/components/ui/radio-group";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@repo/design-system/components/ui/sheet";
import { type RefObject, useEffect, useId, useRef, useState } from "react";

const SHARE_AUDIENCES: readonly string[] = Object.values(ShareAudience);

function isShareAudience(value: string): value is ShareAudience {
  return SHARE_AUDIENCES.includes(value);
}

export const DEFAULT_SHARE_AUDIENCE: ShareAudience = ShareAudience.OnlyMe;

export const ShareReviewOutcome = {
  Cancelled: "cancelled",
  Confirmed: "confirmed",
} as const;
export type ShareReviewOutcome =
  (typeof ShareReviewOutcome)[keyof typeof ShareReviewOutcome];

export function uploadStateAfterShareReview(
  outcome: ShareReviewOutcome
): typeof SessionUploadState.LocalOnly | typeof SessionUploadState.Uploading {
  return outcome === ShareReviewOutcome.Confirmed
    ? SessionUploadState.Uploading
    : SessionUploadState.LocalOnly;
}

export type ShareDataPreviewItem = {
  id: string;
  label: string;
  detail?: string;
};

export type SessionShareReviewSheetCopy = {
  title: string;
  description: string;
  previewHeading: string;
  audienceHeading: string;
  audienceLabel: Record<ShareAudience, string>;
  visibilityStatement: Record<ShareAudience, string>;
  confirmLabel: string;
  cancelLabel: string;
};

export type SessionShareReviewSheetProps = {
  open: boolean;
  copy: SessionShareReviewSheetCopy;
  previewItems: readonly ShareDataPreviewItem[];
  onCancel: () => void;
  onConfirm: (audience: ShareAudience) => void;
  returnFocusRef: RefObject<HTMLElement | null>;
};

export function SessionShareReviewSheet({
  open,
  onCancel,
  onConfirm,
  returnFocusRef,
  ...body
}: SessionShareReviewSheetProps) {
  const ended = useRef(false);
  useEffect(() => {
    if (open) {
      ended.current = false;
    }
  }, [open]);
  const endOnce = (end: () => void) => {
    if (ended.current) {
      return;
    }
    ended.current = true;
    end();
  };
  const cancel = () => endOnce(onCancel);
  const confirm = (audience: ShareAudience) =>
    endOnce(() => onConfirm(audience));

  return (
    <Sheet
      onOpenChange={(next) => {
        if (!next) {
          cancel();
        }
      }}
      open={open}
    >
      <SheetContent
        data-testid="session-share-review-sheet"
        onCloseAutoFocus={(event) => {
          if (returnFocusRef.current) {
            event.preventDefault();
            returnFocusRef.current.focus();
          }
        }}
      >
        <ShareReviewBody onCancel={cancel} onConfirm={confirm} {...body} />
      </SheetContent>
    </Sheet>
  );
}

const FOOTER_BUTTON_CLASS = "h-auto min-h-9 min-w-0 shrink whitespace-normal";

function ShareReviewBody({
  copy,
  previewItems,
  onCancel,
  onConfirm,
}: Omit<SessionShareReviewSheetProps, "open" | "returnFocusRef">) {
  const [audience, setAudience] = useState<ShareAudience>(
    DEFAULT_SHARE_AUDIENCE
  );
  const idPrefix = useId();
  const audienceHeadingId = `${idPrefix}-audience-heading`;
  const visibilityId = `${idPrefix}-visibility`;

  return (
    <>
      <SheetHeader>
        <SheetTitle>{copy.title}</SheetTitle>
        <SheetDescription>{copy.description}</SheetDescription>
      </SheetHeader>

      <div className="flex flex-col gap-6 overflow-y-auto px-4">
        <section aria-label={copy.previewHeading}>
          <h3 className="mb-2 font-medium text-sm">{copy.previewHeading}</h3>
          <ul
            className="divide-y rounded-md border"
            data-testid="session-share-preview"
          >
            {previewItems.map((item) => (
              <li className="flex flex-col gap-0.5 px-3 py-2" key={item.id}>
                <span className="text-sm">{item.label}</span>
                {item.detail ? (
                  <span className="text-muted-foreground text-xs">
                    {item.detail}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col gap-3">
          <h3 className="font-medium text-sm" id={audienceHeadingId}>
            {copy.audienceHeading}
          </h3>
          <RadioGroup
            aria-labelledby={audienceHeadingId}
            onValueChange={(value) => {
              if (isShareAudience(value)) {
                setAudience(value);
              }
            }}
            value={audience}
          >
            {Object.values(ShareAudience).map((option) => {
              const itemId = `${idPrefix}-${option}`;
              return (
                <div className="flex items-center gap-2" key={option}>
                  <RadioGroupItem id={itemId} value={option} />
                  <Label htmlFor={itemId}>{copy.audienceLabel[option]}</Label>
                </div>
              );
            })}
          </RadioGroup>
          <p
            aria-live="polite"
            className="rounded-md bg-muted px-3 py-2 text-sm"
            data-audience={audience}
            data-testid="session-share-visibility"
            id={visibilityId}
          >
            {copy.visibilityStatement[audience]}
          </p>
        </section>
      </div>

      <SheetFooter className="flex-row justify-end">
        <Button
          className={FOOTER_BUTTON_CLASS}
          onClick={onCancel}
          type="button"
          variant="outline"
        >
          {copy.cancelLabel}
        </Button>
        <Button
          aria-describedby={visibilityId}
          className={FOOTER_BUTTON_CLASS}
          onClick={() => onConfirm(audience)}
          type="button"
        >
          {copy.confirmLabel}
        </Button>
      </SheetFooter>
    </>
  );
}
