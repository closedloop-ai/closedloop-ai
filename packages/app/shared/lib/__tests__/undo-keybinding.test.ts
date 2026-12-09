import { describe, expect, it } from "vitest";
import {
  describeUndoShortcut,
  matchUndoShortcut,
  resolveShortcutPlatform,
  ShortcutPlatform,
  UndoShortcutAction,
  type UndoShortcutEvent,
} from "../undo-keybinding";

function event(overrides: Partial<UndoShortcutEvent>): UndoShortcutEvent {
  return {
    key: "z",
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...overrides,
  };
}

describe("resolveShortcutPlatform", () => {
  it.each([
    ["MacIntel", ShortcutPlatform.Mac],
    ["macOS", ShortcutPlatform.Mac],
    ["darwin", ShortcutPlatform.Mac],
    ["iPhone", ShortcutPlatform.Mac],
    ["iPad", ShortcutPlatform.Mac],
    ["Win32", ShortcutPlatform.Other],
    ["Linux x86_64", ShortcutPlatform.Other],
  ])("resolves %s to %s", (hint, expected) => {
    expect(resolveShortcutPlatform(hint)).toBe(expected);
  });

  it.each([undefined, null, "", "SomethingNobodyShipped"])(
    "falls back to the Ctrl table for %s",
    (hint) => {
      expect(resolveShortcutPlatform(hint)).toBe(ShortcutPlatform.Other);
    }
  );
});

describe("matchUndoShortcut on macOS", () => {
  const platform = ShortcutPlatform.Mac;

  it("Cmd+Z is undo", () => {
    expect(matchUndoShortcut(event({ metaKey: true }), platform)).toBe(
      UndoShortcutAction.Undo
    );
  });

  it("Cmd+Shift+Z is redo", () => {
    expect(
      matchUndoShortcut(event({ metaKey: true, shiftKey: true }), platform)
    ).toBe(UndoShortcutAction.Redo);
  });

  it("Cmd+Y is NOT bound — browser chrome owns it", () => {
    expect(
      matchUndoShortcut(event({ key: "y", metaKey: true }), platform)
    ).toBeNull();
  });

  it.each([
    ["Ctrl+Z", { ctrlKey: true }],
    ["Ctrl+Shift+Z", { ctrlKey: true, shiftKey: true }],
    ["Ctrl+Y", { key: "y", ctrlKey: true }],
  ])("%s does nothing on macOS", (_label, overrides) => {
    expect(matchUndoShortcut(event(overrides), platform)).toBeNull();
  });

  it("Cmd+Ctrl+Z is refused — a chord the OS may own elsewhere", () => {
    expect(
      matchUndoShortcut(event({ metaKey: true, ctrlKey: true }), platform)
    ).toBeNull();
  });

  it("Alt disqualifies the chord", () => {
    expect(
      matchUndoShortcut(event({ metaKey: true, altKey: true }), platform)
    ).toBeNull();
  });

  it("a bare Z asks for nothing", () => {
    expect(matchUndoShortcut(event({}), platform)).toBeNull();
  });
});

describe("matchUndoShortcut on Windows/Linux", () => {
  const platform = ShortcutPlatform.Other;

  it("Ctrl+Z is undo", () => {
    expect(matchUndoShortcut(event({ ctrlKey: true }), platform)).toBe(
      UndoShortcutAction.Undo
    );
  });

  it.each([
    ["Ctrl+Y", { key: "y", ctrlKey: true }],
    ["Ctrl+Shift+Z", { ctrlKey: true, shiftKey: true }],
  ])("%s is redo", (_label, overrides) => {
    expect(matchUndoShortcut(event(overrides), platform)).toBe(
      UndoShortcutAction.Redo
    );
  });

  it.each([
    ["Cmd+Z", { metaKey: true }],
    ["Cmd+Shift+Z", { metaKey: true, shiftKey: true }],
  ])("%s does nothing off macOS", (_label, overrides) => {
    expect(matchUndoShortcut(event(overrides), platform)).toBeNull();
  });
});

describe("matchUndoShortcut is case-insensitive on the key", () => {
  it("matches the uppercase key a shifted chord reports", () => {
    expect(
      matchUndoShortcut(
        event({ key: "Z", metaKey: true, shiftKey: true }),
        ShortcutPlatform.Mac
      )
    ).toBe(UndoShortcutAction.Redo);
  });
});

describe("matchUndoShortcut with an unusable key on the event (ISS-7493)", () => {
  const withKey = (
    key: unknown,
    overrides: Partial<UndoShortcutEvent>
  ): UndoShortcutEvent =>
    ({ ...event(overrides), key }) as unknown as UndoShortcutEvent;

  const unusableKeys: ReadonlyArray<readonly [string, unknown]> = [
    ["absent", undefined],
    ["null", null],
    ["a number", 42],
    ["an object", {}],
  ];

  it.each(unusableKeys)(
    "asks for nothing instead of throwing on the undo chord, with %s key",
    (_label, key) => {
      const keyless = withKey(key, { metaKey: true });
      expect(() =>
        matchUndoShortcut(keyless, ShortcutPlatform.Mac)
      ).not.toThrow();
      expect(matchUndoShortcut(keyless, ShortcutPlatform.Mac)).toBeNull();
    }
  );

  it.each(unusableKeys)(
    "asks for nothing on the redo chord too, with %s key",
    (_label, key) => {
      const keyless = withKey(key, { ctrlKey: true, shiftKey: true });
      expect(() =>
        matchUndoShortcut(keyless, ShortcutPlatform.Other)
      ).not.toThrow();
      expect(matchUndoShortcut(keyless, ShortcutPlatform.Other)).toBeNull();
    }
  );
});

describe("describeUndoShortcut", () => {
  it.each([
    [ShortcutPlatform.Mac, UndoShortcutAction.Undo, "⌘Z"],
    [ShortcutPlatform.Mac, UndoShortcutAction.Redo, "⌘⇧Z"],
    [ShortcutPlatform.Other, UndoShortcutAction.Undo, "Ctrl+Z"],
    [ShortcutPlatform.Other, UndoShortcutAction.Redo, "Ctrl+Y"],
  ])("renders %s %s as %s", (platform, action, expected) => {
    expect(describeUndoShortcut(platform, action)).toBe(expected);
  });
});
