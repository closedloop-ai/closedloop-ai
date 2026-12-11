export const DocSyncToolbarLabel = {
  Toolbar: "Floating toolbar",
  BlockSelector: "Turn into…",
  Text: "Text",
  Heading1: "Heading 1",
  Heading2: "Heading 2",
  Heading3: "Heading 3",
  BulletList: "Bullet list",
  NumberedList: "Numbered list",
  Blockquote: "Blockquote",
  Bold: "Bold",
  Italic: "Italic",
  Underline: "Underline",
  Strikethrough: "Strikethrough",
  InlineCode: "Inline code",
  AddComment: "Add a comment",
  Comment: "Comment",
} as const;
export type DocSyncToolbarLabel =
  (typeof DocSyncToolbarLabel)[keyof typeof DocSyncToolbarLabel];

export const DocSyncToolbarShortcut = {
  Bold: "Mod-B",
  Italic: "Mod-I",
  Underline: "Mod-U",
  Strikethrough: "Mod-Shift-S",
  InlineCode: "Mod-E",
} as const;
export type DocSyncToolbarShortcut =
  (typeof DocSyncToolbarShortcut)[keyof typeof DocSyncToolbarShortcut];

export type ShortcutKeyDisplay = { title: string; key: string };

const COMMAND_KEY: ShortcutKeyDisplay = { title: "Command", key: "⌘" };
const CONTROL_KEY: ShortcutKeyDisplay = { title: "Ctrl", key: "⌃" };
const SHIFT_KEY: ShortcutKeyDisplay = { title: "Shift", key: "⇧" };

const APPLE_PLATFORM_PATTERN = /Mac|iPod|iPhone|iPad/;

export function shortcutKeys(
  shortcut: DocSyncToolbarShortcut,
  platform: string
): ShortcutKeyDisplay[] {
  return shortcut.split("-").map((key) => {
    const lower = key.toLowerCase();
    if (lower === "mod") {
      return APPLE_PLATFORM_PATTERN.test(platform) ? COMMAND_KEY : CONTROL_KEY;
    }
    if (lower === "shift") {
      return SHIFT_KEY;
    }
    return { title: key, key };
  });
}
