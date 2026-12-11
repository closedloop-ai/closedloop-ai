import { DocumentStatus } from "@repo/api/src/types/document";
import {
  type UndoCommandContext,
  UndoEntityType,
  UndoMutationKind,
} from "@repo/api/src/types/undo-command";
import { describe, expect, it } from "vitest";
import {
  commitRedo,
  commitUndo,
  EMPTY_UNDO_STACK,
  pushUndoEntry,
  resolveRedoRequest,
  resolveUndoRequest,
  UNDO_STACK_LIMIT,
  UndoRequestStatus,
  type UndoStackEntry,
} from "../undo-stack";

const SESSIONS_SCOPE = "/acme/sessions";
const DOCUMENT_SCOPE = "/acme/documents/prd-1";

function context(entityId: string): UndoCommandContext {
  return {
    entity: { type: UndoEntityType.Artifact, ids: [entityId] },
    priorValue: { [entityId]: DocumentStatus.Draft },
    newValue: { [entityId]: DocumentStatus.Approved },
  };
}

function entry(id: string, scopeKey: string): UndoStackEntry {
  return {
    id,
    kind: UndoMutationKind.ArtifactStatusChange,
    scopeKey,
    label: `Change status of ${id}`,
    context: context(id),
  };
}

describe("an empty stack", () => {
  it("reports Empty rather than an out-of-scope entry", () => {
    expect(resolveUndoRequest(EMPTY_UNDO_STACK, SESSIONS_SCOPE)).toEqual({
      status: UndoRequestStatus.Empty,
    });
    expect(resolveRedoRequest(EMPTY_UNDO_STACK, SESSIONS_SCOPE)).toEqual({
      status: UndoRequestStatus.Empty,
    });
  });
});

describe("scope decides whether the top entry may be undone", () => {
  it("is Ready when the top entry belongs to the scope in view", () => {
    const state = pushUndoEntry(EMPTY_UNDO_STACK, entry("a", SESSIONS_SCOPE));
    const request = resolveUndoRequest(state, SESSIONS_SCOPE);

    expect(request.status).toBe(UndoRequestStatus.Ready);
  });

  it("REFUSES, carrying the entry, when the top entry is on another screen", () => {
    const stranded = entry("a", SESSIONS_SCOPE);
    const state = pushUndoEntry(EMPTY_UNDO_STACK, stranded);
    const request = resolveUndoRequest(state, DOCUMENT_SCOPE);

    expect(request.status).toBe(UndoRequestStatus.OutOfScope);
    expect(request).toHaveProperty("entry", stranded);
  });

  it("does not skip past the out-of-scope top entry to an older in-scope one", () => {
    let state = pushUndoEntry(EMPTY_UNDO_STACK, entry("older", DOCUMENT_SCOPE));
    state = pushUndoEntry(state, entry("newer", SESSIONS_SCOPE));

    const request = resolveUndoRequest(state, DOCUMENT_SCOPE);

    expect(request.status).toBe(UndoRequestStatus.OutOfScope);
    expect(request).toHaveProperty("entry.id", "newer");
  });
});

describe("pushing a new mutation", () => {
  it("clears the redo future", () => {
    const undone = entry("a", SESSIONS_SCOPE);
    const state = commitUndo(pushUndoEntry(EMPTY_UNDO_STACK, undone), undone);
    expect(state.future).toHaveLength(1);

    const afterPush = pushUndoEntry(state, entry("b", SESSIONS_SCOPE));

    expect(afterPush.future).toEqual([]);
    expect(afterPush.past).toHaveLength(1);
  });
});

describe("the stack is bounded", () => {
  function pushSequence(count: number) {
    let state = EMPTY_UNDO_STACK;
    for (let index = 0; index < count; index += 1) {
      state = pushUndoEntry(state, entry(`e${index}`, SESSIONS_SCOPE));
    }
    return state;
  }

  it("evicts the OLDEST entry once the cap is reached", () => {
    const state = pushSequence(UNDO_STACK_LIMIT + 1);

    expect(state.past).toHaveLength(UNDO_STACK_LIMIT);
    expect(state.past.at(0)?.id).toBe("e1");
    expect(state.past.at(-1)?.id).toBe(`e${UNDO_STACK_LIMIT}`);
  });

  it("keeps every entry while the stack is under the cap", () => {
    const state = pushSequence(UNDO_STACK_LIMIT);

    expect(state.past).toHaveLength(UNDO_STACK_LIMIT);
    expect(state.past.at(0)?.id).toBe("e0");
  });

  it("leaves redo consistent across an evicting push", () => {
    const overflowing = pushSequence(UNDO_STACK_LIMIT + 1);
    const top = overflowing.past.at(-1) as UndoStackEntry;
    const undone = commitUndo(overflowing, top);
    expect(undone.future).toEqual([top]);

    const afterEvictingPush = pushUndoEntry(
      undone,
      entry("newest", SESSIONS_SCOPE)
    );

    expect(afterEvictingPush.future).toEqual([]);
    expect(afterEvictingPush.past.length).toBeLessThanOrEqual(UNDO_STACK_LIMIT);
    expect(resolveRedoRequest(afterEvictingPush, SESSIONS_SCOPE)).toEqual({
      status: UndoRequestStatus.Empty,
    });
  });
});

describe("committing a move", () => {
  it("moves the entry from past to future on undo, and back on redo", () => {
    const only = entry("a", SESSIONS_SCOPE);
    const pushed = pushUndoEntry(EMPTY_UNDO_STACK, only);

    const undone = commitUndo(pushed, only);
    expect(undone.past).toEqual([]);
    expect(undone.future).toEqual([only]);

    const redone = commitRedo(undone, only);
    expect(redone.past).toEqual([only]);
    expect(redone.future).toEqual([]);
  });

  it("refuses to commit an undo for an entry that is no longer on top", () => {
    let state = pushUndoEntry(EMPTY_UNDO_STACK, entry("a", SESSIONS_SCOPE));
    const raced = state.past[0];
    state = pushUndoEntry(state, entry("b", SESSIONS_SCOPE));

    expect(commitUndo(state, raced)).toEqual(state);
  });

  it("refuses to commit a redo for an entry that is no longer on top", () => {
    const first = entry("a", SESSIONS_SCOPE);
    const second = entry("b", SESSIONS_SCOPE);
    let state = commitUndo(pushUndoEntry(EMPTY_UNDO_STACK, first), first);
    state = commitUndo(pushUndoEntry(state, second), second);

    expect(commitRedo(state, first)).toEqual(state);
  });
});
