"use client";

import type { HocuspocusProvider } from "@hocuspocus/provider";

export const PEER_CARET_LABEL_IDLE_MS = 3000;

export const PEER_CARET_IDLE_ATTRIBUTE = "data-peer-idle";

export type PeerCaretLabels = ReturnType<typeof createPeerCaretLabels>;

type Awareness = NonNullable<HocuspocusProvider["awareness"]>;

type AwarenessChange = {
  added: number[];
  updated: number[];
  removed: number[];
};

export function createPeerCaretLabels(idleMs = PEER_CARET_LABEL_IDLE_MS) {
  const carets = new Map<number, Set<HTMLElement>>();
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  const idle = new Set<number>();

  const paint = (peer: number) => {
    const hidden = idle.has(peer);
    for (const caret of carets.get(peer) ?? []) {
      caret.toggleAttribute(PEER_CARET_IDLE_ATTRIBUTE, hidden);
    }
  };

  const prune = (peer: number) => {
    const live = carets.get(peer);
    for (const caret of live ?? []) {
      if (!caret.isConnected) {
        live?.delete(caret);
      }
    }
    if (live?.size === 0) {
      carets.delete(peer);
    }
  };

  const touch = (peer: number) => {
    clearTimeout(timers.get(peer));
    idle.delete(peer);
    paint(peer);
    timers.set(
      peer,
      setTimeout(() => {
        timers.delete(peer);
        prune(peer);
        if (carets.has(peer)) {
          idle.add(peer);
          paint(peer);
        }
      }, idleMs)
    );
  };

  return {
    register(peer: number, caret: HTMLElement) {
      const live = carets.get(peer) ?? new Set<HTMLElement>();
      live.add(caret);
      carets.set(peer, live);
      if (idle.has(peer)) {
        caret.toggleAttribute(PEER_CARET_IDLE_ATTRIBUTE, true);
      } else if (!timers.has(peer)) {
        touch(peer);
      }
    },
    touch,
    release(peer: number) {
      clearTimeout(timers.get(peer));
      timers.delete(peer);
      carets.delete(peer);
      idle.delete(peer);
    },
    dispose() {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
      carets.clear();
      idle.clear();
    },
  };
}

export function watchPeerCursors(
  awareness: Awareness,
  labels: Pick<PeerCaretLabels, "touch" | "release">
): () => void {
  const cursors = new Map<number, string>();
  const onChange = ({ added, updated, removed }: AwarenessChange) => {
    for (const clientId of removed) {
      cursors.delete(clientId);
      labels.release(clientId);
    }
    const states = awareness.getStates();
    for (const clientId of [...added, ...updated]) {
      if (clientId === awareness.clientID) {
        continue;
      }
      const state: Record<string, unknown> | undefined = states.get(clientId);
      const cursor = JSON.stringify(state?.[CURSOR_FIELD] ?? null);
      if (cursors.get(clientId) === cursor) {
        continue;
      }
      cursors.set(clientId, cursor);
      labels.touch(clientId);
    }
  };
  awareness.on("change", onChange);
  return () => awareness.off("change", onChange);
}

const CURSOR_FIELD = "cursor";
