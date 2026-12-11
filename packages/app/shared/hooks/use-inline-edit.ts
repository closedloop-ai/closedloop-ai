"use client";

import { refocusInlineEditControlIfOwned } from "@repo/design-system/components/ui/inline-edit-feedback";
import { useCommitLedger } from "@repo/design-system/components/ui/use-commit-ledger";
import { useDirtyEditGuard } from "@repo/design-system/components/ui/use-dirty-edit-guard";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

export const InlineEditErrorKind = {
  Save: "save",
  Validation: "validation",
} as const;
export type InlineEditErrorKind =
  (typeof InlineEditErrorKind)[keyof typeof InlineEditErrorKind];

type UseInlineEditOptions = {
  scopeKey: string;
  initialValue: string;
  onSave: InlineEditSave;
  onChange?: (newValue: string) => void;
  allowEmpty?: boolean;
  emptyErrorMessage?: string;
  saveErrorMessage: string;
};

export function useInlineEdit<
  T extends HTMLInputElement | HTMLTextAreaElement,
>({
  initialValue,
  scopeKey,
  onSave,
  onChange,
  allowEmpty = false,
  emptyErrorMessage,
  saveErrorMessage,
}: UseInlineEditOptions) {
  const feedbackOwnerMountedRef = useRef(true);
  useEffect(() => {
    feedbackOwnerMountedRef.current = true;
    return () => {
      feedbackOwnerMountedRef.current = false;
    };
  }, []);
  const [value, setValue] = useState(initialValue);
  const [inputValue, setInputValueState] = useState(initialValue);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<InlineEditError | null>(null);
  const errorMessageId = useId();
  const inputRef = useRef<T>(null);
  const draftRef = useRef(initialValue);
  const setInputValue = (next: string) => {
    draftRef.current = next;
    setInputValueState(next);
    if (
      error?.kind === InlineEditErrorKind.Validation ||
      (error !== null && next.trim() === ledger.current())
    ) {
      setError(null);
    }
  };
  const cancellingRef = useRef(false);
  const ledger = useCommitLedger(initialValue);
  const savesInFlightRef = useRef(0);
  const scopeKeyRef = useRef(scopeKey);
  const scopeVersionRef = useRef(0);
  const nextAcceptedTokenRef = useRef(0);
  const latestAcceptedTokenRef = useRef(0);
  const scopeOnSaveRef = useRef(onSave);

  useLayoutEffect(() => {
    if (scopeKeyRef.current === scopeKey) {
      scopeOnSaveRef.current = onSave;
      return;
    }
    const departingDraft = draftRef.current;
    if (
      isUncommittedInlineEdit(
        departingDraft,
        value,
        allowEmpty,
        ledger.current()
      )
    ) {
      const expectedValue =
        savesInFlightRef.current === 0 ? ledger.current() : undefined;
      scopeOnSaveRef
        .current(departingDraft.trim(), expectedValue)
        .catch(ignoreDepartedSaveFailure);
    }
    scopeKeyRef.current = scopeKey;
    scopeOnSaveRef.current = onSave;
    scopeVersionRef.current += 1;
    nextAcceptedTokenRef.current = 0;
    latestAcceptedTokenRef.current = 0;
    savesInFlightRef.current = 0;
    cancellingRef.current = false;
    ledger.replace(initialValue);
    draftRef.current = initialValue;
    setValue(initialValue);
    setInputValueState(initialValue);
    setIsPending(false);
    setError(null);
  }, [allowEmpty, initialValue, ledger, onSave, scopeKey, value]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    const draft = draftRef.current;
    const holdsTyping =
      input !== null &&
      input.ownerDocument.activeElement === input &&
      draft !== ledger.current() &&
      draft.trim() !== ledger.current();
    latestAcceptedTokenRef.current = ++nextAcceptedTokenRef.current;
    ledger.reset(initialValue);
    setValue(initialValue);
    if (!holdsTyping) {
      draftRef.current = initialValue;
      setInputValueState(initialValue);
    }
  }, [initialValue, ledger]);

  useLayoutEffect(() => {
    if (error?.kind === InlineEditErrorKind.Save && !isPending) {
      refocusInlineEditControlIfOwned(inputRef.current);
    }
  }, [error, isPending]);

  const submit = (trimmedValue: string, save: InlineEditSave = onSave) => {
    const submissionScope = scopeVersionRef.current;
    const recoverableErrorOwner = () =>
      feedbackOwnerMountedRef.current &&
      scopeVersionRef.current === submissionScope;
    const acceptedToken = ++nextAcceptedTokenRef.current;
    setIsPending(true);
    setError(null);
    const expectedValue =
      savesInFlightRef.current === 0 ? ledger.current() : undefined;
    savesInFlightRef.current += 1;
    ledger.submit(
      trimmedValue,
      (next) =>
        save(next, expectedValue, recoverableErrorOwner).finally(() => {
          if (scopeVersionRef.current !== submissionScope) {
            return;
          }
          savesInFlightRef.current -= 1;
          setIsPending(false);
        }),
      keepTheUsersTyping,
      ({ accepted, authoritative, submitted }) => {
        if (scopeVersionRef.current !== submissionScope) {
          return;
        }
        if (accepted && acceptedToken > latestAcceptedTokenRef.current) {
          latestAcceptedTokenRef.current = acceptedToken;
          setValue(submitted);
          onChange?.(submitted);
        }
        if (accepted && authoritative) {
          setError(null);
        } else if (authoritative) {
          setError({
            kind: InlineEditErrorKind.Save,
            message: saveErrorMessage,
          });
        }
      }
    );
  };

  const handleSave = (nextFocus?: EventTarget | null) => {
    if (cancellingRef.current) {
      cancellingRef.current = false;
      return;
    }

    const trimmedValue = inputValue.trim();

    if (!(trimmedValue || allowEmpty)) {
      if (emptyErrorMessage) {
        setError({
          kind: InlineEditErrorKind.Validation,
          message: emptyErrorMessage,
        });
      }
      if (nextFocus == null || nextFocus === inputRef.current) {
        refocusInlineEditControlIfOwned(inputRef.current);
      }
      return;
    }

    if (trimmedValue === ledger.current()) {
      setError(null);
      return;
    }

    submit(trimmedValue);
  };

  const handleCancel = () => {
    cancellingRef.current = true;
    setError(null);
    setInputValue(ledger.current());
    inputRef.current?.blur();
  };

  const hasUncommittedEdit = () => {
    const draft = draftRef.current;
    return isUncommittedInlineEdit(draft, value, allowEmpty, ledger.current());
  };

  useDirtyEditGuard({
    hasUncommittedEdit,
    commit: () => {
      if (hasUncommittedEdit()) {
        submit(draftRef.current.trim(), scopeOnSaveRef.current);
      }
    },
  });

  return {
    value,
    inputValue,
    setInputValue,
    inputRef,
    isPending,
    error,
    errorMessageId,
    handleSave,
    handleCancel,
  };
}

export type InlineEditError = Readonly<{
  kind: InlineEditErrorKind;
  message: string;
}>;

function keepTheUsersTyping() {}

function isUncommittedInlineEdit(
  draft: string,
  confirmedValue: string,
  allowEmpty: boolean,
  ledgerValue: string
): boolean {
  const trimmedValue = draft.trim();
  return (
    draft !== confirmedValue &&
    Boolean(trimmedValue || allowEmpty) &&
    trimmedValue !== ledgerValue
  );
}

function ignoreDepartedSaveFailure() {}

type InlineEditSave = (
  trimmedValue: string,
  expectedValue: string | undefined,
  recoverableErrorOwner?: () => boolean
) => Promise<unknown>;
