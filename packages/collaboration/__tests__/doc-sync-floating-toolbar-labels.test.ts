import { describe, expect, it } from "vitest";
import {
  DocSyncToolbarShortcut,
  shortcutKeys,
} from "../client/doc-sync-floating-toolbar-labels";

describe("shortcutKeys", () => {
  it("shows Mod as Command on Apple platforms and Ctrl elsewhere", () => {
    expect(shortcutKeys(DocSyncToolbarShortcut.Bold, "MacIntel")).toEqual([
      { title: "Command", key: "⌘" },
      { title: "B", key: "B" },
    ]);
    expect(shortcutKeys(DocSyncToolbarShortcut.Bold, "Linux x86_64")).toEqual([
      { title: "Ctrl", key: "⌃" },
      { title: "B", key: "B" },
    ]);
  });

  it("shows Shift as its glyph between the modifier and the letter", () => {
    expect(shortcutKeys(DocSyncToolbarShortcut.Strikethrough, "Win32")).toEqual(
      [
        { title: "Ctrl", key: "⌃" },
        { title: "Shift", key: "⇧" },
        { title: "S", key: "S" },
      ]
    );
  });
});
