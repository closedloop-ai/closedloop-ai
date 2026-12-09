"use client";

import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import { LiveblocksCommentMark } from "@repo/document-schema/liveblocks";
import { Extension } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret, {
  type CollaborationCaretOptions,
} from "@tiptap/extension-collaboration-caret";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import {
  getRelativeSelection,
  yCursorPlugin,
  yCursorPluginKey,
  ySyncPluginKey,
  yUndoPluginKey,
} from "@tiptap/y-tiptap";
import { useContext, useLayoutEffect, useMemo, useRef } from "react";
import {
  createAbsolutePositionFromRelativePosition,
  createRelativePositionFromTypeIndex,
  type Doc,
  RelativePosition,
  type UndoManager,
} from "yjs";
import { ANONYMOUS_USER_NAME } from "../shared/presence-utils";
import { getConsistentColor } from "../shared/user-colors";
import {
  createPeerCaretLabels,
  type PeerCaretLabels,
  watchPeerCursors,
} from "./doc-sync-caret-labels";
import {
  type DocSyncConfig,
  DocSyncConfigContext,
  type DocSyncResolvedUser,
} from "./doc-sync-config";
import { createDocSyncMentionPicker } from "./doc-sync-mention-picker";
import {
  DocSyncGroupMentionNode,
  DocSyncMentionNode,
} from "./doc-sync-mention-views";
import { useDocSyncRoom } from "./doc-sync-room";
import "./doc-sync-carets.css";

export function useDocSyncExtension(): Extension | null {
  const room = useDocSyncRoom()?.room ?? null;
  const config = useContext(DocSyncConfigContext);
  const configRef = useRef<DocSyncConfig | null>(config);
  useLayoutEffect(() => {
    configRef.current = config;
  }, [config]);
  const selfId = config?.self?.id;
  const selfColor = config?.self?.color;

  return useMemo(() => {
    if (!room) {
      return null;
    }
    const resolveUser = (id: string) => configRef.current?.resolveUser(id);
    const labels = createPeerCaretLabels();
    return Extension.create({
      name: "docSyncCollaboration",
      addExtensions() {
        return [
          DocSyncCollaboration.configure({
            document: room.ydoc,
            field: DOCUMENT_FRAGMENT_FIELD,
          }),
          DocSyncCollaborationCaret.configure({
            provider: room.provider,
            user: selfId ? { id: selfId, color: selfColor } : {},
            render: (user, clientId) =>
              renderPeerCaret(peerUserId(user), clientId, resolveUser, labels),
            selectionRender: (user) => peerSelection(peerUserId(user)),
          }),
          LiveblocksCommentMark,
          DocSyncMentionNode,
          DocSyncGroupMentionNode,
          createDocSyncMentionPicker(() => configRef.current),
        ];
      },
      addProseMirrorPlugins() {
        return [
          new Plugin({
            key: PEER_CARET_LABELS_KEY,
            view: () => {
              const { awareness } = room.provider;
              const stop = awareness
                ? watchPeerCursors(awareness, labels)
                : undefined;
              return { destroy: () => stop?.() };
            },
          }),
        ];
      },
      onDestroy() {
        labels.dispose();
      },
    });
  }, [room, selfId, selfColor]);
}

function peerUserId(user: Record<string, unknown>): string | undefined {
  return typeof user.id === "string" && user.id ? user.id : undefined;
}

function renderPeerCaret(
  userId: string | undefined,
  clientId: number,
  resolveUser: (id: string) => DocSyncResolvedUser | undefined,
  labels: PeerCaretLabels
): HTMLElement {
  const doc = globalThis.document;
  const resolved = userId ? resolveUser(userId) : undefined;
  const caret = doc.createElement("span");
  caret.classList.add("collaboration-carets__caret", DOC_SYNC_CARET_CLASS);
  if (userId) {
    caret.style.setProperty(PEER_COLOR_PROPERTY, getConsistentColor(userId));
  }
  const label = doc.createElement("div");
  label.classList.add("collaboration-carets__label");
  label.append(doc.createTextNode(resolved?.name ?? ANONYMOUS_USER_NAME));
  caret.append(label);
  labels.register(clientId, caret);
  return caret;
}

function peerSelection(userId: string | undefined) {
  return {
    nodeName: "span",
    class: `collaboration-carets__selection ${DOC_SYNC_CARET_SELECTION_CLASS}`,
    ...(userId && {
      style: `${PEER_COLOR_PROPERTY}: ${getConsistentColor(userId)}`,
    }),
  };
}

const PEER_COLOR_PROPERTY = "--doc-sync-peer-color";

type DocSyncCaretOptions = Omit<CollaborationCaretOptions, "render"> & {
  render: (user: Record<string, unknown>, clientId: number) => HTMLElement;
};

const DocSyncCollaborationCaret =
  CollaborationCaret.extend<DocSyncCaretOptions>({
    addProseMirrorPlugins() {
      const { provider, render, selectionRender } = this.options;
      const plugins = (this.parent?.() ?? []).filter(
        (plugin) => plugin.spec.key !== yCursorPluginKey
      );
      plugins.push(
        yCursorPlugin(provider.awareness, {
          cursorBuilder: render,
          selectionBuilder: selectionRender,
        })
      );
      return plugins;
    },
  });

const PEER_CARET_LABELS_KEY = new PluginKey("docSyncPeerCaretLabels");

const DocSyncCollaboration = Collaboration.extend({
  addCommands() {
    const commands = this.parent?.() ?? {};
    return {
      ...commands,
      undo: () => (props) => {
        if (props.dispatch) {
          pinSelectionForHistoryStep(props.state, (manager) =>
            manager.canUndo()
          );
        }
        return commands.undo?.()(props) ?? false;
      },
      redo: () => (props) => {
        if (props.dispatch) {
          pinSelectionForHistoryStep(props.state, (manager) =>
            manager.canRedo()
          );
        }
        return commands.redo?.()(props) ?? false;
      },
    };
  },
});

function pinSelectionForHistoryStep(
  state: EditorState,
  willRun: (manager: UndoManager) => boolean
): void {
  const manager: UndoManager | undefined =
    yUndoPluginKey.getState(state)?.undoManager;
  const binding = ySyncPluginKey.getState(state)?.binding;
  if (!(manager && binding && willRun(manager))) {
    return;
  }
  const selection = getRelativeSelection(binding, state);
  binding.beforeTransactionSelection = {
    ...selection,
    anchor: associateRight(selection.anchor, binding.doc),
    head: associateRight(selection.head, binding.doc),
  };
}

function associateRight(position: unknown, doc: Doc): unknown {
  if (!(position instanceof RelativePosition)) {
    return position;
  }
  const absolute = createAbsolutePositionFromRelativePosition(position, doc);
  return absolute
    ? createRelativePositionFromTypeIndex(absolute.type, absolute.index, 0)
    : position;
}

export const DOC_SYNC_CARET_CLASS = "doc-sync-caret";
export const DOC_SYNC_CARET_SELECTION_CLASS = "doc-sync-caret-selection";
