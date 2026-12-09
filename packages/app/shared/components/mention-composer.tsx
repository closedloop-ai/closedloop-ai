"use client";

import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import { Button } from "@repo/design-system/components/ui/button";
import { Textarea } from "@repo/design-system/components/ui/textarea";
import { AtSignIcon } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  applyMentionSelection,
  filterMentionCandidates,
  findActiveMentionQuery,
  type MentionUser,
  mentionDisplayName,
} from "../lib/mentions";
import {
  MAX_MENTION_SUGGESTIONS,
  MentionSuggestionList,
  mentionComboboxAria,
} from "./mention-suggestion-list";
import { mentionIdsOfRanges, useMentionRanges } from "./use-mention-ranges";

const TRAILING_WHITESPACE_PATTERN = /\s$/;

type MentionComposerProps = Readonly<{
  placeholder?: string;
  submitLabel?: string;
  cancelLabel?: string;
  minHeightClassName?: string;
  containerClassName?: string;
  defaultValue?: string;
  value?: string;
  onValueChange?: (
    value: string,
    mentions: string[],
    mentionRanges: MentionRange[]
  ) => void;
  ariaLabel?: string;
  helperText?: ReactNode;
  afterField?: ReactNode;
  leadingActions?: ReactNode;
  initialMentions?: readonly MentionUser[];
  initialMentionRanges?: readonly MentionRange[];
  members?: readonly MentionUser[];
  autoFocus?: boolean;
  disabled?: boolean;
  isPending?: boolean;
  labelledBy?: string;
  onCancel?: () => void;
  onSubmit: (payload: {
    body: string;
    mentions: string[];
    mentionRanges: MentionRange[];
  }) => unknown;
}>;

export function MentionComposer({
  placeholder = "Add a comment...",
  submitLabel = "Comment",
  cancelLabel = "Cancel",
  minHeightClassName = "min-h-[72px]",
  containerClassName = "flex flex-col gap-2",
  defaultValue = "",
  value: controlledValue,
  onValueChange,
  ariaLabel,
  helperText,
  afterField,
  leadingActions,
  initialMentions,
  initialMentionRanges,
  members,
  autoFocus = false,
  disabled = false,
  isPending = false,
  labelledBy,
  onCancel,
  onSubmit,
}: MentionComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const listboxId = useId();
  const pendingCaretRef = useRef<number | null>(null);
  const [uncontrolledValue, setUncontrolledValue] = useState(defaultValue);
  const controlled = controlledValue !== undefined;
  const value = controlled ? controlledValue : uncontrolledValue;
  const [mentionQuery, setMentionQuery] = useState<{
    start: number;
    query: string;
  } | null>(null);
  const mentionRanges = useMentionRanges({
    value,
    initialMentionRanges,
    initialMentions,
  });
  function setValue(
    next: string,
    edit: Parameters<typeof mentionRanges.track>[1] = {}
  ) {
    if (!controlled) {
      setUncontrolledValue(next);
    }
    const ranges = mentionRanges.track(next, edit);
    onValueChange?.(next, mentionIdsOfRanges(ranges), ranges);
  }

  useEffect(() => {
    if (!autoFocus) {
      return;
    }
    const el = textareaRef.current;
    if (el) {
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(end, end);
    }
  }, [autoFocus]);

  useLayoutEffect(() => {
    const pendingCaret = pendingCaretRef.current;
    if (pendingCaret === null) {
      return;
    }
    pendingCaretRef.current = null;
    const el = textareaRef.current;
    if (!el) {
      return;
    }
    el.focus();
    el.setSelectionRange(pendingCaret, pendingCaret);
  });

  const suggestions = useMemo(() => {
    if (!(mentionQuery && members)) {
      return [] as MentionUser[];
    }
    const candidates: MentionUser[] = members.map((user) => ({
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      avatarUrl: user.avatarUrl,
      active: user.active,
    }));
    return filterMentionCandidates(candidates, mentionQuery.query).slice(
      0,
      MAX_MENTION_SUGGESTIONS
    );
  }, [mentionQuery, members]);

  const showSuggestions = Boolean(mentionQuery) && suggestions.length > 0;

  const suggestionsKey = `${mentionQuery?.start}:${mentionQuery?.query}:${suggestions.map((user) => user.id).join(",")}`;
  const [highlight, setHighlight] = useState({ key: suggestionsKey, index: 0 });
  if (highlight.key !== suggestionsKey) {
    setHighlight({ key: suggestionsKey, index: 0 });
  }
  const activeIndex = highlight.key === suggestionsKey ? highlight.index : 0;
  function moveHighlight(step: number) {
    const count = suggestions.length;
    setHighlight({
      key: suggestionsKey,
      index: (activeIndex + step + count) % count,
    });
  }

  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    if (!showSuggestions) {
      return;
    }
    const measure = () => {
      const el = textareaRef.current;
      if (el) {
        setAnchorRect(el.getBoundingClientRect());
      }
    };
    measure();
    globalThis.addEventListener("scroll", measure, true);
    globalThis.addEventListener("resize", measure);
    const el = textareaRef.current;
    const observer =
      el && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measure)
        : null;
    observer?.observe(el as Element);
    return () => {
      globalThis.removeEventListener("scroll", measure, true);
      globalThis.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [showSuggestions]);

  function syncMentionQuery(nextValue: string, caret: number) {
    setMentionQuery(findActiveMentionQuery(nextValue, caret));
  }

  function handleChange(nextValue: string) {
    const caret = textareaRef.current?.selectionStart ?? nextValue.length;
    setValue(nextValue, { caret });
    syncMentionQuery(nextValue, caret);
  }

  function openPickerFromButton() {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }
    const caret = textarea.selectionStart ?? value.length;
    const before = value.slice(0, caret);
    const needsSpace =
      before.length > 0 && !TRAILING_WHITESPACE_PATTERN.test(before);
    const insertion = `${needsSpace ? " " : ""}@`;
    const nextValue = `${before}${insertion}${value.slice(caret)}`;
    const nextCaret = before.length + insertion.length;
    pendingCaretRef.current = nextCaret;
    setValue(nextValue, { caret: nextCaret });
    syncMentionQuery(nextValue, nextCaret);
  }

  function selectMention(user: MentionUser) {
    if (!mentionQuery) {
      return;
    }
    const caret = textareaRef.current?.selectionStart ?? value.length;
    const label = mentionDisplayName(user);
    const { value: nextValue, caret: nextCaret } = applyMentionSelection({
      value,
      caret,
      start: mentionQuery.start,
      label,
    });
    pendingCaretRef.current = nextCaret;
    setValue(nextValue, {
      caret: nextCaret,
      pick: { user, start: mentionQuery.start },
    });
    setMentionQuery(null);
  }

  function submit() {
    if (disabled || isPending) {
      return;
    }
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return;
    }
    const leading = value.length - value.trimStart().length;
    const ranges = mentionRanges.ranges.map((range) => ({
      ...range,
      start: range.start - leading,
      end: range.end - leading,
    }));
    const result = onSubmit({
      body: trimmed,
      mentions: mentionIdsOfRanges(ranges),
      mentionRanges: ranges,
    });
    if (isPromiseLike(result)) {
      result.then(
        () => resetDraft(),
        () => {}
      );
      return;
    }
    resetDraft();
  }

  function resetDraft() {
    setMentionQuery(null);
    if (controlled) {
      return;
    }
    setValue("");
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (showSuggestions && PICKER_MOVE_KEYS.has(event.key)) {
      event.preventDefault();
      moveHighlight(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (showSuggestions && event.key === "Enter") {
      event.preventDefault();
      const active = suggestions[activeIndex];
      if (active) {
        selectMention(active);
      }
      return;
    }
    if (mentionQuery && event.key === "Escape") {
      event.preventDefault();
      setMentionQuery(null);
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      submit();
    }
  }

  const hasContent = value.trim().length > 0;
  const pickerOpen = showSuggestions && anchorRect !== null;

  return (
    <div className={containerClassName} data-comment-control="true">
      {helperText}
      <div className="relative">
        <Textarea
          {...(pickerOpen &&
            mentionComboboxAria(listboxId, suggestions[activeIndex]?.id))}
          aria-label={labelledBy ? undefined : (ariaLabel ?? placeholder)}
          aria-labelledby={labelledBy}
          className={`${minHeightClassName} resize-y text-sm`}
          data-comment-control="true"
          disabled={disabled}
          onChange={(event) => handleChange(event.target.value)}
          onClick={(event) =>
            syncMentionQuery(
              event.currentTarget.value,
              event.currentTarget.selectionStart ?? 0
            )
          }
          onKeyDown={handleKeyDown}
          onKeyUp={(event) =>
            syncMentionQuery(
              event.currentTarget.value,
              event.currentTarget.selectionStart ?? 0
            )
          }
          placeholder={placeholder}
          ref={textareaRef}
          value={value}
        />
        {showSuggestions && anchorRect ? (
          <MentionSuggestionList
            activeIndex={activeIndex}
            anchorRect={anchorRect}
            id={listboxId}
            onActiveIndexChange={(index) =>
              setHighlight({ key: suggestionsKey, index })
            }
            onSelect={selectMention}
            suggestions={suggestions}
          />
        ) : null}
      </div>
      {afterField}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            aria-label="Mention"
            className="h-7 w-7"
            data-comment-control="true"
            onClick={openPickerFromButton}
            size="icon"
            type="button"
            variant="ghost"
          >
            <AtSignIcon aria-hidden className="h-3.5 w-3.5" />
          </Button>
          {leadingActions}
        </div>
        <div className="ml-auto flex items-center justify-end gap-2">
          {onCancel ? (
            <Button
              data-comment-control="true"
              disabled={isPending}
              onClick={onCancel}
              size="sm"
              title={cancelLabel}
              type="button"
              variant="outline"
            >
              {cancelLabel}
            </Button>
          ) : null}
          <Button
            data-comment-control="true"
            disabled={!hasContent || disabled || isPending}
            onClick={submit}
            size="sm"
            title={submitLabel}
            type="button"
          >
            {submitLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

function isPromiseLike(value: unknown): value is Promise<unknown> {
  return (
    value != null && typeof (value as { then?: unknown }).then === "function"
  );
}

const PICKER_MOVE_KEYS: ReadonlySet<string> = new Set(["ArrowDown", "ArrowUp"]);
