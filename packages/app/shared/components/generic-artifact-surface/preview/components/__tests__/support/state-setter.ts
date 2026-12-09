import type { Dispatch, SetStateAction } from "react";

export function createStateSetter<T>(initial: T): {
  current: () => T;
  set: Dispatch<SetStateAction<T>>;
} {
  let state = initial;
  return {
    current: () => state,
    set: (update) => {
      state = update instanceof Function ? update(state) : update;
    },
  };
}
