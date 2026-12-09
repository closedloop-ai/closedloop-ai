import type { KeyboardEvent, KeyboardEventHandler } from "react";

export function activateOnEnterOrSpace<T extends Element>(
  onActivate: () => void
): KeyboardEventHandler<T> {
  return (event: KeyboardEvent<T>) => {
    if (event.currentTarget !== event.target) {
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onActivate();
    }
  };
}
