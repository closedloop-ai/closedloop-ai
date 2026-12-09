"use client";

import { toast } from "@repo/design-system/components/ui/sonner";
import { useEffect, useRef, useState } from "react";
import { BULK_UNDO_LABEL } from "../../shared/bulk-actions/bulk-selection-copy";
import { INBOX_COPY } from "../lib/inbox-copy";
import { useDeleteNotification } from "./use-delete-notification";

export const NOTIFICATION_UNDO_WINDOW_MS = 5000;

export function usePendingNotificationDeletes() {
  const remove = useDeleteNotification({ onSettled: (id) => release(id) });
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const toasts = useRef(new Map<string, string | number>());
  const send = useRef<(id: string) => void>(() => undefined);
  send.current = (id: string) => {
    remove.mutate(id);
  };

  function release(id: string) {
    setPendingIds((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }

  function request(id: string) {
    setPendingIds((current) => new Set(current).add(id));
    timers.current.set(
      id,
      setTimeout(() => {
        timers.current.delete(id);
        send.current(id);
      }, NOTIFICATION_UNDO_WINDOW_MS)
    );
    toasts.current.set(
      id,
      toast(INBOX_COPY.actions.deletedToast, {
        duration: NOTIFICATION_UNDO_WINDOW_MS,
        action: { label: BULK_UNDO_LABEL, onClick: () => undo(id) },
      })
    );
  }

  function undo(id: string) {
    const timer = timers.current.get(id);
    if (timer === undefined) {
      return;
    }
    clearTimeout(timer);
    timers.current.delete(id);
    release(id);
  }

  useEffect(() => {
    const waiting = timers.current;
    return () => {
      for (const [id, timer] of waiting) {
        clearTimeout(timer);
        send.current(id);
        const toastId = toasts.current.get(id);
        if (toastId !== undefined) {
          toast.dismiss(toastId);
        }
      }
      waiting.clear();
      toasts.current.clear();
    };
  }, []);

  return { pendingIds, request };
}
