import type { KeyboardEvent } from "react";

const SHORTCUT_KEY_PATTERN = /^[1-9]$/;

export function ShortcutNumber({ value }: Readonly<{ value: number }>) {
  return (
    <span
      aria-hidden="true"
      className="flex size-5 shrink-0 items-center justify-center rounded-full border text-[10px] text-muted-foreground"
    >
      {value}
    </span>
  );
}

export function shortcutPick<T>(
  event: KeyboardEvent,
  options: readonly T[]
): T | undefined {
  if (!SHORTCUT_KEY_PATTERN.test(event.key)) {
    return;
  }
  return options[Number(event.key) - 1];
}

export function pickMenuItemByShortcut(event: KeyboardEvent<HTMLElement>) {
  const item = shortcutPick(
    event,
    Array.from(event.currentTarget.querySelectorAll('[role="menuitem"]'))
  );
  if (item instanceof HTMLElement) {
    event.preventDefault();
    item.click();
  }
}
