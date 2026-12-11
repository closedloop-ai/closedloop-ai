import { normalizedEventKey } from "@repo/design-system/lib/keyboard-event-key";

export const ShortcutPlatform = {
  Mac: "mac",
  Other: "other",
} as const;
export type ShortcutPlatform =
  (typeof ShortcutPlatform)[keyof typeof ShortcutPlatform];

export const UndoShortcutAction = {
  Undo: "undo",
  Redo: "redo",
} as const;
export type UndoShortcutAction =
  (typeof UndoShortcutAction)[keyof typeof UndoShortcutAction];

export type UndoChord = {
  readonly key: string;
  readonly shift: boolean;
};

type PlatformUndoBindings = {
  readonly undo: readonly UndoChord[];
  readonly redo: readonly UndoChord[];
};

export const UNDO_SHORTCUT_BINDINGS = {
  [ShortcutPlatform.Mac]: {
    undo: [{ key: "z", shift: false }],
    redo: [{ key: "z", shift: true }],
  },
  [ShortcutPlatform.Other]: {
    undo: [{ key: "z", shift: false }],
    redo: [
      { key: "y", shift: false },
      { key: "z", shift: true },
    ],
  },
} as const satisfies Readonly<Record<ShortcutPlatform, PlatformUndoBindings>>;

export type UndoShortcutEvent = {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly repeat?: boolean;
};

export function resolveShortcutPlatform(
  platformHint: string | undefined | null
): ShortcutPlatform {
  if (!platformHint) {
    return ShortcutPlatform.Other;
  }
  const normalized = platformHint.toLowerCase();
  const isMac =
    normalized.includes("mac") ||
    normalized.includes("iphone") ||
    normalized.includes("ipad") ||
    normalized === "darwin";
  return isMac ? ShortcutPlatform.Mac : ShortcutPlatform.Other;
}

function hasPrimaryModifierOnly(
  event: UndoShortcutEvent,
  platform: ShortcutPlatform
): boolean {
  if (platform === ShortcutPlatform.Mac) {
    return event.metaKey && !event.ctrlKey;
  }
  return event.ctrlKey && !event.metaKey;
}

function matchesChord(event: UndoShortcutEvent, chord: UndoChord): boolean {
  return (
    normalizedEventKey(event) === chord.key && event.shiftKey === chord.shift
  );
}

export function matchUndoShortcut(
  event: UndoShortcutEvent,
  platform: ShortcutPlatform
): UndoShortcutAction | null {
  if (event.altKey || !hasPrimaryModifierOnly(event, platform)) {
    return null;
  }
  const bindings = UNDO_SHORTCUT_BINDINGS[platform];
  if (bindings.undo.some((chord) => matchesChord(event, chord))) {
    return UndoShortcutAction.Undo;
  }
  if (bindings.redo.some((chord) => matchesChord(event, chord))) {
    return UndoShortcutAction.Redo;
  }
  return null;
}

const PRIMARY_MODIFIER_LABEL = {
  [ShortcutPlatform.Mac]: "⌘",
  [ShortcutPlatform.Other]: "Ctrl+",
} as const satisfies Readonly<Record<ShortcutPlatform, string>>;

const SHIFT_LABEL = {
  [ShortcutPlatform.Mac]: "⇧",
  [ShortcutPlatform.Other]: "Shift+",
} as const satisfies Readonly<Record<ShortcutPlatform, string>>;

export function describeUndoShortcut(
  platform: ShortcutPlatform,
  action: UndoShortcutAction
): string {
  const bindings = UNDO_SHORTCUT_BINDINGS[platform];
  const [chord] =
    action === UndoShortcutAction.Undo ? bindings.undo : bindings.redo;
  const shift = chord.shift ? SHIFT_LABEL[platform] : "";
  return `${PRIMARY_MODIFIER_LABEL[platform]}${shift}${chord.key.toUpperCase()}`;
}
