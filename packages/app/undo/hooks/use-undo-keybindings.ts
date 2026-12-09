"use client";

import {
  isUndoableCommand,
  type UndoApiCall,
} from "@repo/api/src/types/undo-command";
import { undoRegistryEntryFor } from "@repo/api/src/types/undo-command-registry";
import { usePath } from "@repo/navigation/use-path";
import { type QueryClient, QueryClientContext } from "@tanstack/react-query";
import { useContext, useEffect, useRef } from "react";
import type { ApiClient } from "../../shared/api/create-api-client";
import { useApiClientOptional } from "../../shared/api/use-api-client-optional";
import { useFeatureFlagEnabledOptional } from "../../shared/feature-flags/use-feature-flag-enabled";
import { isEditableEventTarget } from "../../shared/lib/editable-event-target";
import { UNDO_KEYBINDINGS_FEATURE_FLAG_KEY } from "../../shared/lib/feature-flags";
import { dispatchUndoCalls } from "../../shared/lib/undo-dispatch";
import {
  matchUndoShortcut,
  resolveShortcutPlatform,
  UndoShortcutAction,
} from "../../shared/lib/undo-keybinding";
import { convergeUndoCaches } from "../lib/undo-cache-convergence";
import { UndoRequestStatus, type UndoStackEntry } from "../lib/undo-stack";
import {
  type UndoStackController,
  useUndoStackOptional,
} from "./use-undo-stack";

function callsFor(
  entry: UndoStackEntry,
  action: UndoShortcutAction
): readonly UndoApiCall[] | null {
  const registryEntry = undoRegistryEntryFor(entry.kind);
  if (!isUndoableCommand(registryEntry)) {
    return null;
  }
  return action === UndoShortcutAction.Undo
    ? registryEntry.inverse(entry.context)
    : registryEntry.forward(entry.context);
}

async function runShortcut(
  action: UndoShortcutAction,
  stack: UndoStackController,
  client: ApiClient,
  scopeKey: string,
  queryClients: readonly QueryClient[]
): Promise<void> {
  const request =
    action === UndoShortcutAction.Undo
      ? stack.resolveUndo(scopeKey)
      : stack.resolveRedo(scopeKey);
  if (request.status !== UndoRequestStatus.Ready) {
    return;
  }
  const calls = callsFor(request.entry, action);
  if (!calls) {
    return;
  }
  try {
    await dispatchUndoCalls(client, calls);
  } finally {
    convergeUndoCaches(queryClients, request.entry, client).catch(
      () => undefined
    );
  }
  if (action === UndoShortcutAction.Undo) {
    stack.commitUndo(request.entry);
    return;
  }
  stack.commitRedo(request.entry);
}

export function useUndoKeybindings(
  extraQueryClients: readonly QueryClient[] = []
): void {
  const enabled = useFeatureFlagEnabledOptional(
    UNDO_KEYBINDINGS_FEATURE_FLAG_KEY
  );
  const stack = useUndoStackOptional();
  const client = useApiClientOptional();
  const scopeKey = usePath();
  const queryClient = useContext(QueryClientContext);
  const queryClientsRef = useRef<readonly QueryClient[]>([]);
  queryClientsRef.current = [
    ...new Set([...(queryClient ? [queryClient] : []), ...extraQueryClients]),
  ];

  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!(enabled && stack && client)) {
      return;
    }
    const platform = resolveShortcutPlatform(globalThis.navigator?.platform);

    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableEventTarget(event.target)) {
        return;
      }
      const action = matchUndoShortcut(event, platform);
      if (!action) {
        return;
      }
      event.preventDefault();
      if (event.repeat || inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      runShortcut(action, stack, client, scopeKey, queryClientsRef.current)
        .catch(() => {})
        .finally(() => {
          inFlightRef.current = false;
        });
    };

    globalThis.document.addEventListener("keydown", onKeyDown);
    return () => globalThis.document.removeEventListener("keydown", onKeyDown);
  }, [enabled, stack, client, scopeKey]);
}
