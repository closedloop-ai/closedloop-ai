// @vitest-environment jsdom

import {
  HocuspocusProvider,
  HocuspocusProviderWebsocket,
} from "@hocuspocus/provider";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Doc } from "yjs";
import {
  createPeerCaretLabels,
  PEER_CARET_IDLE_ATTRIBUTE,
  PEER_CARET_LABEL_IDLE_MS,
  watchPeerCursors,
} from "../client/doc-sync-caret-labels";
import { DocSyncAwarenessField } from "../client/doc-sync-room";

const cleanups: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
  vi.useRealTimers();
});

describe("createPeerCaretLabels", () => {
  it("fades a peer's label after it is idle, and shows it again when the peer moves", () => {
    const labels = createPeerCaretLabels();
    const caret = mountedCaret();
    labels.register(GRACE_TAB, caret);

    vi.advanceTimersByTime(PEER_CARET_LABEL_IDLE_MS - 1);
    expect(isHidden(caret)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(isHidden(caret)).toBe(true);

    labels.touch(GRACE_TAB);
    expect(isHidden(caret)).toBe(false);
    vi.advanceTimersByTime(PEER_CARET_LABEL_IDLE_MS - 1);
    labels.touch(GRACE_TAB);
    vi.advanceTimersByTime(PEER_CARET_LABEL_IDLE_MS - 1);
    expect(isHidden(caret)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(isHidden(caret)).toBe(true);
  });

  it("keeps each client's clock apart", () => {
    const labels = createPeerCaretLabels();
    const ada = mountedCaret();
    const grace = mountedCaret();
    labels.register(ADA_TAB, ada);
    vi.advanceTimersByTime(PEER_CARET_LABEL_IDLE_MS - 1);
    labels.register(GRACE_TAB, grace);
    vi.advanceTimersByTime(1);

    expect(isHidden(ada)).toBe(true);
    expect(isHidden(grace)).toBe(false);
  });

  it("builds a rebuilt caret of an idle peer already faded", () => {
    const labels = createPeerCaretLabels();
    const first = mountedCaret();
    labels.register(GRACE_TAB, first);
    vi.advanceTimersByTime(PEER_CARET_LABEL_IDLE_MS);

    const rebuilt = mountedCaret();
    labels.register(GRACE_TAB, rebuilt);
    expect(isHidden(rebuilt)).toBe(true);

    labels.touch(GRACE_TAB);
    expect(isHidden(first)).toBe(false);
    expect(isHidden(rebuilt)).toBe(false);
  });

  it("clears its timers on dispose", () => {
    const labels = createPeerCaretLabels();
    labels.register(ADA_TAB, mountedCaret());
    labels.register(GRACE_TAB, mountedCaret());
    expect(vi.getTimerCount()).toBe(2);

    labels.dispose();

    expect(vi.getTimerCount()).toBe(0);
  });

  it("lets go of a peer that leaves after its label faded", () => {
    const labels = createPeerCaretLabels();
    const departed = mountedCaret();
    labels.register(GRACE_TAB, departed);
    vi.advanceTimersByTime(PEER_CARET_LABEL_IDLE_MS);
    expect(isHidden(departed)).toBe(true);

    labels.release(GRACE_TAB);

    labels.touch(GRACE_TAB);
    expect(isHidden(departed)).toBe(true);
    const rejoined = mountedCaret();
    labels.register(GRACE_TAB, rejoined);
    expect(isHidden(rejoined)).toBe(false);
  });

  it("clears a departing peer's timer", () => {
    const labels = createPeerCaretLabels();
    labels.register(GRACE_TAB, mountedCaret());
    expect(vi.getTimerCount()).toBe(1);

    labels.release(GRACE_TAB);

    expect(vi.getTimerCount()).toBe(0);
  });

  it("drops a caret taken off the page instead of fading the peer", () => {
    const labels = createPeerCaretLabels();
    const detached = mountedCaret();
    labels.register(GRACE_TAB, detached);
    detached.remove();

    vi.advanceTimersByTime(PEER_CARET_LABEL_IDLE_MS);
    expect(isHidden(detached)).toBe(false);

    const rebuilt = mountedCaret();
    labels.register(GRACE_TAB, rebuilt);
    expect(isHidden(rebuilt)).toBe(false);
    vi.advanceTimersByTime(PEER_CARET_LABEL_IDLE_MS);
    expect(isHidden(rebuilt)).toBe(true);
  });

  it("does not mark a peer idle when its clock ran out before any caret", () => {
    const labels = createPeerCaretLabels();
    labels.touch(GRACE_TAB);
    vi.advanceTimersByTime(PEER_CARET_LABEL_IDLE_MS);

    const caret = mountedCaret();
    labels.register(GRACE_TAB, caret);
    expect(isHidden(caret)).toBe(false);
  });
});

describe("watchPeerCursors", () => {
  it("touches a client only when its cursor changes, and never the local client", () => {
    const awareness = createAwareness();
    const touch = vi.fn();
    const stop = watchPeerCursors(awareness, { touch, release: vi.fn() });
    const peer = awareness.clientID + 1;

    setPeerState(awareness, peer, { anchor: 1, head: 1 });
    expect(touch).toHaveBeenLastCalledWith(peer);
    expect(touch).toHaveBeenCalledTimes(1);

    setPeerState(awareness, peer, { anchor: 1, head: 1 });
    expect(touch).toHaveBeenCalledTimes(1);

    setPeerState(awareness, peer, { anchor: 1, head: 4 });
    expect(touch).toHaveBeenCalledTimes(2);

    awareness.setLocalStateField("cursor", { anchor: 2, head: 2 });
    expect(touch).toHaveBeenCalledTimes(2);

    stop();
    setPeerState(awareness, peer, { anchor: 3, head: 3 });
    expect(touch).toHaveBeenCalledTimes(2);
  });

  it("wakes only the tab that moved when one user has two open", () => {
    const awareness = createAwareness();
    const labels = createPeerCaretLabels();
    cleanups.push(() => labels.dispose());
    const stop = watchPeerCursors(awareness, labels);
    cleanups.push(stop);
    const tabA = awareness.clientID + 1;
    const tabB = awareness.clientID + 2;
    setPeerState(awareness, tabA, { anchor: 1, head: 1 });
    setPeerState(awareness, tabB, { anchor: 1, head: 1 });
    const caretA = mountedCaret();
    const caretB = mountedCaret();
    labels.register(tabA, caretA);
    labels.register(tabB, caretB);
    vi.advanceTimersByTime(PEER_CARET_LABEL_IDLE_MS);

    setPeerState(awareness, tabB, { anchor: 1, head: 4 });

    expect(isHidden(caretA)).toBe(true);
    expect(isHidden(caretB)).toBe(false);
  });

  it("releases a client when it leaves the room", () => {
    const awareness = createAwareness();
    const release = vi.fn();
    const stop = watchPeerCursors(awareness, { touch: vi.fn(), release });
    cleanups.push(stop);
    const peer = awareness.clientID + 1;
    setPeerState(awareness, peer, { anchor: 1, head: 1 });

    awareness.states.delete(peer);
    awareness.emit("change", [
      { added: [], updated: [], removed: [peer] },
      "remote",
    ]);

    expect(release).toHaveBeenCalledWith(peer);
  });

  it("touches a client that arrives with no state", () => {
    const awareness = createAwareness();
    const touch = vi.fn();
    const stop = watchPeerCursors(awareness, { touch, release: vi.fn() });
    cleanups.push(stop);
    const peer = awareness.clientID + 1;

    awareness.emit("change", [
      { added: [peer], updated: [], removed: [] },
      "remote",
    ]);
    awareness.emit("change", [
      { added: [], updated: [peer], removed: [] },
      "remote",
    ]);

    expect(touch).toHaveBeenCalledTimes(1);
    expect(touch).toHaveBeenCalledWith(peer);
  });
});

function mountedCaret(): HTMLElement {
  const caret = globalThis.document.createElement("span");
  globalThis.document.body.append(caret);
  cleanups.push(() => caret.remove());
  return caret;
}

function isHidden(caret: HTMLElement): boolean {
  return caret.hasAttribute(PEER_CARET_IDLE_ATTRIBUTE);
}

function createAwareness() {
  const ydoc = new Doc();
  const websocketProvider = new HocuspocusProviderWebsocket({
    url: "ws://127.0.0.1:1",
    autoConnect: false,
  });
  const provider = new HocuspocusProvider({
    name: "org-1:artifact:PRD-1",
    document: ydoc,
    websocketProvider,
  });
  cleanups.push(() => {
    provider.destroy();
    websocketProvider.destroy();
    ydoc.destroy();
  });
  const { awareness } = provider;
  if (!awareness) {
    throw new Error("provider has no awareness");
  }
  return awareness;
}

function setPeerState(
  awareness: ReturnType<typeof createAwareness>,
  clientId: number,
  cursor: { anchor: number; head: number }
) {
  const added = !awareness.states.has(clientId);
  awareness.states.set(clientId, {
    [DocSyncAwarenessField.User]: { id: "user-2" },
    cursor,
  });
  awareness.emit("change", [
    {
      added: added ? [clientId] : [],
      updated: added ? [] : [clientId],
      removed: [],
    },
    "remote",
  ]);
}

const ADA_TAB = 1;
const GRACE_TAB = 2;
