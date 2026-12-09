"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  commitRedo,
  commitUndo,
  EMPTY_UNDO_STACK,
  pushUndoEntry,
  resolveRedoRequest,
  resolveUndoRequest,
  type UndoRequest,
  type UndoStackEntry,
  type UndoStackState,
} from "../lib/undo-stack";

export type UndoStackController = {
  push: (entry: UndoStackEntry) => void;
  resolveUndo: (scopeKey: string) => UndoRequest;
  resolveRedo: (scopeKey: string) => UndoRequest;
  commitUndo: (entry: UndoStackEntry) => void;
  commitRedo: (entry: UndoStackEntry) => void;
};

const UndoStackContext = createContext<UndoStackController | null>(null);

export function UndoStackProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<UndoStackState>(EMPTY_UNDO_STACK);

  const stateRef = useRef(state);
  stateRef.current = state;

  const resolveUndo = useCallback(
    (scopeKey: string) => resolveUndoRequest(stateRef.current, scopeKey),
    []
  );
  const resolveRedo = useCallback(
    (scopeKey: string) => resolveRedoRequest(stateRef.current, scopeKey),
    []
  );

  const controller = useMemo<UndoStackController>(
    () => ({
      push: (entry) => setState((previous) => pushUndoEntry(previous, entry)),
      resolveUndo,
      resolveRedo,
      commitUndo: (entry) =>
        setState((previous) => commitUndo(previous, entry)),
      commitRedo: (entry) =>
        setState((previous) => commitRedo(previous, entry)),
    }),
    [resolveUndo, resolveRedo]
  );

  return <UndoStackContext value={controller}>{children}</UndoStackContext>;
}

export function useUndoStackOptional(): UndoStackController | null {
  return useContext(UndoStackContext);
}
