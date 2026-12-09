import type {
  UndoCommandContext,
  UndoMutationKind,
} from "@repo/api/src/types/undo-command";

export type UndoStackEntry = {
  readonly id: string;
  readonly kind: UndoMutationKind;
  readonly scopeKey: string;
  readonly label: string;
  readonly context: UndoCommandContext;
};

export type UndoStackState = {
  readonly past: readonly UndoStackEntry[];
  readonly future: readonly UndoStackEntry[];
};

export const EMPTY_UNDO_STACK: UndoStackState = { past: [], future: [] };

export const UndoRequestStatus = {
  Ready: "ready",
  Empty: "empty",
  OutOfScope: "out_of_scope",
} as const;
export type UndoRequestStatus =
  (typeof UndoRequestStatus)[keyof typeof UndoRequestStatus];

export type UndoRequest =
  | {
      readonly status: typeof UndoRequestStatus.Ready;
      readonly entry: UndoStackEntry;
    }
  | { readonly status: typeof UndoRequestStatus.Empty }
  | {
      readonly status: typeof UndoRequestStatus.OutOfScope;
      readonly entry: UndoStackEntry;
    };

function resolveTop(
  entries: readonly UndoStackEntry[],
  scopeKey: string
): UndoRequest {
  const entry = entries.at(-1);
  if (!entry) {
    return { status: UndoRequestStatus.Empty };
  }
  if (entry.scopeKey !== scopeKey) {
    return { status: UndoRequestStatus.OutOfScope, entry };
  }
  return { status: UndoRequestStatus.Ready, entry };
}

export const UNDO_STACK_LIMIT = 50;

export function pushUndoEntry(
  state: UndoStackState,
  entry: UndoStackEntry
): UndoStackState {
  const past = [...state.past, entry];
  return {
    past: past.length > UNDO_STACK_LIMIT ? past.slice(-UNDO_STACK_LIMIT) : past,
    future: [],
  };
}

export function resolveUndoRequest(
  state: UndoStackState,
  scopeKey: string
): UndoRequest {
  return resolveTop(state.past, scopeKey);
}

export function resolveRedoRequest(
  state: UndoStackState,
  scopeKey: string
): UndoRequest {
  return resolveTop(state.future, scopeKey);
}

export function commitUndo(
  state: UndoStackState,
  entry: UndoStackEntry
): UndoStackState {
  if (state.past.at(-1)?.id !== entry.id) {
    return state;
  }
  return {
    past: state.past.slice(0, -1),
    future: [...state.future, entry],
  };
}

export function commitRedo(
  state: UndoStackState,
  entry: UndoStackEntry
): UndoStackState {
  if (state.future.at(-1)?.id !== entry.id) {
    return state;
  }
  return {
    past: [...state.past, entry],
    future: state.future.slice(0, -1),
  };
}
