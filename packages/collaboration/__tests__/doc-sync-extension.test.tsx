// @vitest-environment jsdom

import {
  HocuspocusProvider,
  HocuspocusProviderWebsocket,
} from "@hocuspocus/provider";
import { createDocumentExtensions } from "@repo/document-schema/extensions";
import { LiveblocksSchemaName } from "@repo/document-schema/liveblocks";
import { act, render, waitFor } from "@testing-library/react";
import type { Editor, Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { EditorContent, useEditor } from "@tiptap/react";
import {
  absolutePositionToRelativePosition,
  ySyncPluginKey,
  yUndoPluginKey,
} from "@tiptap/y-tiptap";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Doc, relativePositionToJSON } from "yjs";
import {
  PEER_CARET_IDLE_ATTRIBUTE,
  PEER_CARET_LABEL_IDLE_MS,
} from "../client/doc-sync-caret-labels";
import {
  type DocSyncConfig,
  DocSyncConfigContext,
} from "../client/doc-sync-config";
import {
  DOC_SYNC_CARET_CLASS,
  DOC_SYNC_CARET_SELECTION_CLASS,
  useDocSyncExtension,
} from "../client/doc-sync-extension";
import type { DocSyncRoomState } from "../client/doc-sync-room";
import { ANONYMOUS_USER_NAME } from "../shared/presence-utils";

const { mockUseDocSyncRoom } = vi.hoisted(() => ({
  mockUseDocSyncRoom: vi.fn<() => DocSyncRoomState | undefined>(),
}));

vi.mock("../client/doc-sync-room", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../client/doc-sync-room")>()),
  useDocSyncRoom: mockUseDocSyncRoom,
}));

const USERS: Record<string, { name: string; avatarUrl?: string }> = {
  "user-1": { name: "Ada Lovelace" },
  "user-2": { name: "Grace Hopper", avatarUrl: "https://img.example/g.png" },
};

const CONFIG: DocSyncConfig = {
  fetchToken: () => Promise.reject(new Error("unused")),
  self: { id: "user-1", color: "var(--color-red-500)" },
  resolveUser: (id) => USERS[id],
  mentionCandidates: [],
  maxMentionSuggestions: 6,
  renderMentionSuggestions: () => null,
};

const cleanups: (() => void)[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

describe("useDocSyncExtension", () => {
  it("is null while the room connects", () => {
    mockUseDocSyncRoom.mockReturnValue({ room: null, failed: false });
    let extension: Extension | null | undefined;
    function Probe() {
      extension = useDocSyncExtension();
      return null;
    }
    render(
      <DocSyncConfigContext.Provider value={CONFIG}>
        <Probe />
      </DocSyncConfigContext.Provider>
    );
    expect(extension).toBeNull();
  });

  it("binds Collaboration on the document fragment and adds carets", async () => {
    const editor = await mountEditor();
    const names = editor.extensionManager.extensions.map((ext) => ext.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "collaboration",
        "collaborationCaret",
        LiveblocksSchemaName.CommentMark,
        LiveblocksSchemaName.Mention,
        LiveblocksSchemaName.GroupMention,
      ])
    );
    const collaboration = editor.extensionManager.extensions.find(
      (ext) => ext.name === "collaboration"
    );
    expect(collaboration?.options.field).toBe("default");
  });

  it("renders mentions with the text the Liveblocks node views render", async () => {
    const editor = await mountEditor();
    act(() => {
      editor.commands.setContent({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              mention(LiveblocksSchemaName.Mention, "user-2"),
              mention(LiveblocksSchemaName.Mention, "user-unknown"),
              mention(LiveblocksSchemaName.GroupMention, "group-1"),
            ],
          },
        ],
      });
    });

    await waitFor(() =>
      expect(mentionTexts()).toEqual([
        "@Grace Hopper",
        "@Anonymous",
        "@group-1",
      ])
    );
  });

  it("renders a user mention with no id as Anonymous without resolving it", async () => {
    const resolveUser = vi.fn((id: string) =>
      id === "" ? { name: "Resolved empty id" } : USERS[id]
    );
    const editor = await mountEditor({ ...CONFIG, resolveUser });
    act(() => {
      editor.commands.setContent(
        paragraphOf(mention(LiveblocksSchemaName.Mention, ""))
      );
    });

    await waitFor(() =>
      expect(mentionTexts()).toEqual([`@${ANONYMOUS_USER_NAME}`])
    );
    expect(resolveUser).not.toHaveBeenCalled();
  });

  it("marks a mention selected only while the node is selected", async () => {
    const editor = await mountEditor();
    act(() => {
      editor.commands.setContent(
        paragraphOf(mention(LiveblocksSchemaName.Mention, "user-2"))
      );
    });
    await waitFor(() => expect(mentionTexts()).toEqual(["@Grace Hopper"]));
    expect(selectedMentions()).toBe(0);

    act(() => {
      editor.commands.setNodeSelection(1);
    });

    await waitFor(() => expect(selectedMentions()).toBe(1));

    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    });

    await waitFor(() => expect(selectedMentions()).toBe(0));
  });

  it("keeps comment anchors as Liveblocks thread marks", async () => {
    const editor = await mountEditor();
    act(() => {
      editor.commands.setContent({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "anchored",
                marks: [
                  {
                    type: LiveblocksSchemaName.CommentMark,
                    attrs: { threadId: "th_1" },
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    const mark = globalThis.document.querySelector(
      ".lb-tiptap-thread-mark[data-lb-thread-id='th_1']"
    );
    expect(mark?.textContent).toBe("anchored");
  });

  it("leaves the caret after a redone replacement, as the Liveblocks binding does", async () => {
    const editor = await mountEditor();
    act(() => {
      editor.commands.setContent("<p>alpha beta gamma</p>");
    });
    yUndoPluginKey.getState(editor.state).undoManager.stopCapturing();
    act(() => {
      editor.commands.setTextSelection({ from: 7, to: 11 });
      editor.commands.insertContent("DELTA");
    });
    expect(editor.getText()).toBe("alpha DELTA gamma");

    act(() => {
      editor.commands.undo();
    });
    expect(editor.getText()).toBe("alpha beta gamma");
    act(() => {
      editor.commands.redo();
    });

    expect(editor.getText()).toBe("alpha DELTA gamma");
    const { anchor, head } = editor.state.selection;
    expect({ anchor, head }).toEqual({ anchor: 12, head: 12 });
  });

  it("pins no selection for an undo or redo with nothing to run", async () => {
    const editor = await mountEditor();
    const { binding } = ySyncPluginKey.getState(editor.state);
    const before = binding.beforeTransactionSelection;

    let undone = true;
    let redone = true;
    act(() => {
      undone = editor.commands.undo();
      redone = editor.commands.redo();
    });

    expect({ undone, redone }).toEqual({ undone: false, redone: false });
    expect(binding.beforeTransactionSelection).toBe(before);
  });

  it("pins no selection when undo or redo is only checked, not dispatched", async () => {
    const editor = await mountEditor();
    act(() => {
      editor.commands.setContent("<p>alpha</p>");
    });
    yUndoPluginKey.getState(editor.state).undoManager.stopCapturing();
    const { binding } = ySyncPluginKey.getState(editor.state);
    const before = binding.beforeTransactionSelection;

    const canUndo = editor.can().undo();

    expect(canUndo).toBe(true);
    expect(binding.beforeTransactionSelection).toBe(before);
    expect(editor.getText()).toBe("alpha");

    act(() => {
      editor.commands.undo();
    });
    const afterUndo = binding.beforeTransactionSelection;

    const canRedo = editor.can().redo();

    expect(canRedo).toBe(true);
    expect(binding.beforeTransactionSelection).toBe(afterUndo);
    expect(editor.getText()).toBe("");
  });

  it("labels a caret from the org user list, never from the peer", async () => {
    const editor = await mountEditor();
    const caret = editor.extensionManager.extensions.find(
      (ext) => ext.name === "collaborationCaret"
    );
    const render = caret?.options.render as CaretOptions["render"];

    const known = render({ id: "user-2", name: "Peer-chosen name" }, PEER_TAB);
    expect(known.textContent).toBe("Grace Hopper");
    expect(known.querySelector("img")).toBeNull();
    expect(known.style.getPropertyValue("--doc-sync-peer-color")).not.toBe("");
    expect([...known.classList]).toEqual([
      "collaboration-carets__caret",
      DOC_SYNC_CARET_CLASS,
    ]);

    const unknown = render(
      { id: "user-x", name: "Peer-chosen name" },
      PEER_TAB
    );
    expect(unknown.textContent).toBe("Anonymous");
    expect(unknown.querySelector("img")).toBeNull();
  });

  it.each([
    ["no id", {}],
    ["an empty id", { id: "" }],
    ["a non-string id", { id: 7 }],
  ])(
    "renders an uncoloured Anonymous caret for a peer with %s",
    async (_label, user) => {
      const resolveUser = vi.fn(CONFIG.resolveUser);
      const editor = await mountEditor({ ...CONFIG, resolveUser });
      const caret = caretOptions(editor);

      const element = caret.render(user, PEER_TAB);
      expect(element.textContent).toBe(ANONYMOUS_USER_NAME);
      expect(element.querySelector("img")).toBeNull();
      expect(element.style.getPropertyValue("--doc-sync-peer-color")).toBe("");
      expect(resolveUser).not.toHaveBeenCalled();
    }
  );

  it("fades a peer's caret label when idle and shows it when the peer's cursor moves", async () => {
    const caret = caretOptions(await mountEditor());
    const awareness = mockUseDocSyncRoom()?.room?.provider.awareness;
    if (!awareness) {
      throw new Error("room has no awareness");
    }
    vi.useFakeTimers();
    const peer = awareness.clientID + 1;
    const element = caret.render({ id: "user-2" }, peer);
    globalThis.document.body.append(element);
    cleanups.push(() => element.remove());

    vi.advanceTimersByTime(PEER_CARET_LABEL_IDLE_MS);
    expect(element.hasAttribute(PEER_CARET_IDLE_ATTRIBUTE)).toBe(true);

    awareness.states.set(peer, {
      user: { id: "user-2" },
      cursor: { anchor: 1, head: 1 },
    });
    awareness.emit("change", [
      { added: [peer], updated: [], removed: [] },
      "remote",
    ]);
    expect(element.hasAttribute(PEER_CARET_IDLE_ATTRIBUTE)).toBe(false);
    act(() => {
      vi.advanceTimersByTime(0);
    });
  });

  it("still fades a peer's caret label after the editor's plugins are reconfigured", async () => {
    const editor = await mountEditor();
    const caret = caretOptions(editor);
    vi.useFakeTimers();
    const element = caret.render({ id: "user-2" }, PEER_TAB);
    globalThis.document.body.append(element);
    cleanups.push(() => element.remove());

    act(() => {
      editor.registerPlugin(
        new Plugin({ key: new PluginKey("reconfigureProbe") })
      );
    });
    vi.advanceTimersByTime(PEER_CARET_LABEL_IDLE_MS);

    expect(element.hasAttribute(PEER_CARET_IDLE_ATTRIBUTE)).toBe(true);
  });

  it("keeps a caret label per tab when one user has two open", async () => {
    const editor = await mountEditor();
    act(() => {
      editor.commands.setContent(
        paragraphOf({ type: "text", text: "shared paragraph" })
      );
    });
    const awareness = mockUseDocSyncRoom()?.room?.provider.awareness;
    if (!awareness) {
      throw new Error("room has no awareness");
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.useFakeTimers();
    const tabA = awareness.clientID + 1;
    const tabB = awareness.clientID + 2;
    act(() => {
      setRemoteCursor(editor, awareness, tabA, 2);
      setRemoteCursor(editor, awareness, tabB, 5);
    });
    const carets = () => [
      ...globalThis.document.querySelectorAll<HTMLElement>(
        `.${DOC_SYNC_CARET_CLASS}`
      ),
    ];
    expect(carets().map((caret) => caret.textContent)).toEqual([
      "Grace Hopper",
      "Grace Hopper",
    ]);
    vi.advanceTimersByTime(PEER_CARET_LABEL_IDLE_MS);
    expect(carets().every(isIdle)).toBe(true);

    act(() => {
      setRemoteCursor(editor, awareness, tabB, 7);
    });

    expect(carets().map(isIdle)).toEqual([true, false]);
  });

  it("colours a peer's selection only when the peer has an id", async () => {
    const caret = caretOptions(await mountEditor());
    const caretColor = caret
      .render({ id: "user-2" }, PEER_TAB)
      .style.getPropertyValue("--doc-sync-peer-color");

    expect(caret.selectionRender({ id: "user-2" })).toEqual({
      nodeName: "span",
      class: `collaboration-carets__selection ${DOC_SYNC_CARET_SELECTION_CLASS}`,
      style: `--doc-sync-peer-color: ${caretColor}`,
    });
    expect(caret.selectionRender({ id: "" })).toEqual({
      nodeName: "span",
      class: `collaboration-carets__selection ${DOC_SYNC_CARET_SELECTION_CLASS}`,
    });
  });

  it("advertises the signed-in user on the caret, and nobody when signed out", async () => {
    expect(caretOptions(await mountEditor()).user).toEqual(
      expect.objectContaining({ id: "user-1", color: "var(--color-red-500)" })
    );
    const signedOut = caretOptions(
      await mountEditor({ ...CONFIG, self: null })
    ).user;
    expect(signedOut).not.toHaveProperty("id");
    expect(signedOut.color).not.toBe("var(--color-red-500)");
  });
});

type CaretOptions = {
  user: Record<string, unknown>;
  render: (user: Record<string, unknown>, clientId: number) => HTMLElement;
  selectionRender: (user: Record<string, unknown>) => Record<string, unknown>;
};

function caretOptions(editor: Editor): CaretOptions {
  const caret = editor.extensionManager.extensions.find(
    (ext) => ext.name === "collaborationCaret"
  );
  if (!caret) {
    throw new Error("collaborationCaret is not registered");
  }
  return caret.options;
}

async function mountEditor(config: DocSyncConfig = CONFIG) {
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
  mockUseDocSyncRoom.mockReturnValue({
    room: { provider, ydoc },
    failed: false,
  });

  const mounted: { editor: Editor | null } = { editor: null };
  function Harness() {
    const extension = useDocSyncExtension();
    const editor = useEditor({
      immediatelyRender: true,
      extensions: [
        ...createDocumentExtensions({ undoRedo: false }),
        ...(extension ? [extension] : []),
      ],
    });
    mounted.editor = editor;
    return <EditorContent editor={editor} />;
  }
  const view = render(
    <DocSyncConfigContext.Provider value={config}>
      <Harness />
    </DocSyncConfigContext.Provider>
  );
  cleanups.unshift(() => view.unmount());
  await waitFor(() => expect(mounted.editor).not.toBeNull());
  const { editor } = mounted;
  if (!editor) {
    throw new Error("editor did not mount");
  }
  return editor;
}

function mention(type: string, id: string) {
  return { type, attrs: { id } };
}

function mentionTexts() {
  return [...globalThis.document.querySelectorAll(".lb-tiptap-mention")].map(
    (node) => node.textContent
  );
}

function paragraphOf(node: Record<string, unknown>) {
  return { type: "doc", content: [{ type: "paragraph", content: [node] }] };
}

function isIdle(caret: HTMLElement) {
  return caret.hasAttribute(PEER_CARET_IDLE_ATTRIBUTE);
}

function setRemoteCursor(
  editor: Editor,
  awareness: NonNullable<HocuspocusProvider["awareness"]>,
  clientId: number,
  pos: number
) {
  const ystate = ySyncPluginKey.getState(editor.state);
  const position = relativePositionToJSON(
    absolutePositionToRelativePosition(pos, ystate.type, ystate.binding.mapping)
  );
  const added = !awareness.states.has(clientId);
  awareness.states.set(clientId, {
    user: { id: "user-2" },
    cursor: { anchor: position, head: position },
  });
  awareness.emit("change", [
    {
      added: added ? [clientId] : [],
      updated: added ? [] : [clientId],
      removed: [],
    },
    "remote",
  ]);
  vi.advanceTimersByTime(0);
}

function selectedMentions() {
  return globalThis.document.querySelectorAll(".lb-mention-selected").length;
}

const PEER_TAB = 7;
