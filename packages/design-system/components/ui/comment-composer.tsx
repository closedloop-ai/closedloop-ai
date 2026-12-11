"use client";

import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { Textarea } from "@closedloop-ai/design-system/components/ui/textarea";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

export type CommentComposerProps = {
  value?: string;
  defaultValue?: string;
  placeholder?: string;
  ariaLabel?: string;
  submitLabel?: ReactNode;
  cancelLabel?: ReactNode;
  disabled?: boolean;
  isPending?: boolean;
  clearOnSubmit?: boolean;
  minHeightClassName?: string;
  containerClassName?: string;
  footerClassName?: string;
  leadingActions?: ReactNode;
  helperText?: ReactNode;
  afterField?: ReactNode;
  onValueChange?: (value: string) => void;
  onSubmit: (body: string) => void;
  onCancel?: () => void;
};

export function CommentComposer({
  value,
  defaultValue = "",
  placeholder = "Add a comment...",
  ariaLabel,
  submitLabel = "Comment",
  cancelLabel = "Cancel",
  disabled = false,
  isPending = false,
  clearOnSubmit = true,
  minHeightClassName = "min-h-[96px]",
  containerClassName,
  footerClassName,
  leadingActions,
  helperText,
  afterField,
  onValueChange,
  onSubmit,
  onCancel,
}: Readonly<CommentComposerProps>) {
  const [internalValue, setInternalValue] = useState(defaultValue);
  const draft = value ?? internalValue;

  const hasUserEditedRef = useRef(false);

  useEffect(() => {
    if (value === undefined && !hasUserEditedRef.current) {
      setInternalValue(defaultValue);
    }
  }, [defaultValue, value]);

  function setDraft(nextValue: string) {
    if (value === undefined) {
      hasUserEditedRef.current = true;
      setInternalValue(nextValue);
    }
    onValueChange?.(nextValue);
  }

  function submit() {
    const trimmed = draft.trim();
    if (trimmed.length === 0 || disabled || isPending) {
      return;
    }
    onSubmit(trimmed);
    if (value === undefined && clearOnSubmit) {
      hasUserEditedRef.current = false;
      setInternalValue("");
      onValueChange?.("");
    }
  }

  function handleCancelClick(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (value === undefined) {
      hasUserEditedRef.current = false;
      setInternalValue(defaultValue);
      onValueChange?.(defaultValue);
    }
    onCancel?.();
  }

  function handleSubmitClick(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    submit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      submit();
    }
  }

  const hasContent = draft.trim().length > 0;

  return (
    <div
      className={containerClassName ?? "flex flex-col gap-2"}
      data-comment-control="true"
    >
      {helperText == null ? null : helperText}
      <Textarea
        aria-label={ariaLabel ?? placeholder}
        className={`${minHeightClassName} resize-y text-sm`}
        data-comment-control="true"
        disabled={disabled || isPending}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        value={draft}
      />
      {afterField == null ? null : afterField}
      <div
        className={
          footerClassName ??
          (leadingActions == null
            ? "flex justify-end"
            : "flex flex-wrap items-center justify-between gap-2")
        }
      >
        {leadingActions == null ? null : (
          <div className="flex items-center gap-1">{leadingActions}</div>
        )}
        <div className="ml-auto flex items-center justify-end gap-2">
          {onCancel ? (
            <Button
              data-comment-control="true"
              disabled={disabled || isPending}
              onClick={handleCancelClick}
              size="sm"
              type="button"
              variant="outline"
            >
              {cancelLabel}
            </Button>
          ) : null}
          <Button
            data-comment-control="true"
            disabled={disabled || isPending || !hasContent}
            onClick={handleSubmitClick}
            size="sm"
            type="button"
          >
            {submitLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
