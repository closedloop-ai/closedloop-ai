"use client";

import { useMemo, useRef } from "react";

export function useCommitLedger<T = string>(
  initialValue: T,
  isEqual: (left: T, right: T) => boolean = sameValue
): CommitLedger<T> {
  const nextTokenRef = useRef(0);
  const confirmedRef = useRef<CommitEntry<T>>({ token: 0, value: initialValue });
  const pendingRef = useRef<CommitEntry<T>[]>([]);
  const committedRef = useRef(initialValue);

  return useMemo<CommitLedger<T>>(
    () => ({
      current: () => committedRef.current,

      reset: (value: T) => {
        if (
          pendingRef.current.some((entry) => isEqual(entry.value, value)) ||
          (pendingRef.current.length > 0 &&
            isEqual(value, confirmedRef.current.value))
        ) {
          return;
        }
        nextTokenRef.current += 1;
        confirmedRef.current = { token: nextTokenRef.current, value };
        pendingRef.current = [];
        committedRef.current = value;
      },

      replace: (value: T) => {
        nextTokenRef.current += 1;
        confirmedRef.current = { token: nextTokenRef.current, value };
        pendingRef.current = [];
        committedRef.current = value;
      },

      submit: (next, onCommit, onResolved, onSettled) => {
        nextTokenRef.current += 1;
        const entry: CommitEntry<T> = { token: nextTokenRef.current, value: next };
        pendingRef.current = [...pendingRef.current, entry];
        committedRef.current = next;

        const settle = (accepted: boolean) => {
          pendingRef.current = pendingRef.current.filter(
            (candidate) => candidate.token !== entry.token
          );
          if (accepted && entry.token > confirmedRef.current.token) {
            confirmedRef.current = entry;
          }
          const resolvedEntry = highestFact(
            confirmedRef.current,
            pendingRef.current
          );
          const resolved = resolvedEntry.value;
          const authoritative = entry.token === nextTokenRef.current;
          onSettled?.({
            accepted,
            authoritative,
            submitted: entry.value,
          });
          if (resolved === committedRef.current) {
            return;
          }
          committedRef.current = resolved;
          onResolved(resolved);
        };

        try {
          Promise.resolve(onCommit(next)).then(
            () => settle(true),
            () => settle(false)
          );
        } catch {
          settle(false);
        }
      },
    }),
    [isEqual]
  );
}

export type CommitLedger<T = string> = Readonly<{
  current: () => T;
  reset: (value: T) => void;
  replace: (value: T) => void;
  submit: (
    next: T,
    onCommit: (next: T) => Promise<unknown> | void,
    onResolved: (resolved: T) => void,
    onSettled?: (result: CommitSettlement<T>) => void
  ) => void;
}>;

export type CommitSettlement<T> = Readonly<{
  accepted: boolean;
  authoritative: boolean;
  submitted: T;
}>;

type CommitEntry<T> = Readonly<{ token: number; value: T }>;

function highestFact<T>(
  confirmed: CommitEntry<T>,
  pending: CommitEntry<T>[]
): CommitEntry<T> {
  let best = confirmed;
  for (const entry of pending) {
    if (entry.token > best.token) {
      best = entry;
    }
  }
  return best;
}

export function sameOrderedValues(
  left: readonly string[],
  right: readonly string[]
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function sameValue<T>(left: T, right: T): boolean {
  return left === right;
}
