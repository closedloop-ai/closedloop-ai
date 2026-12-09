"use client";

import {
  type RefObject,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";

const NARROW_COMMENTS_QUERY = "(max-width: 1024px)";
const RAIL_GUTTER_PX = 96;
const RAIL_MIN_PX = 220;

function subscribeNarrow(onChange: () => void) {
  const query = globalThis.window.matchMedia(NARROW_COMMENTS_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const readNarrow = () =>
  globalThis.window.matchMedia(NARROW_COMMENTS_QUERY).matches;
const readNarrowOnServer = () => true;

export function useDesignCommentsRail(rootRef: RefObject<HTMLElement | null>) {
  const narrow = useSyncExternalStore(
    subscribeNarrow,
    readNarrow,
    readNarrowOnServer
  );
  const [open, setOpen] = useState(true);
  const [rootWidth, setRootWidth] = useState(1200);

  useEffect(() => {
    const element = rootRef.current;
    if (!element) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setRootWidth(entry.contentRect.width);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [rootRef]);

  return {
    availableWidth: Math.max(RAIL_MIN_PX, rootWidth - RAIL_GUTTER_PX),
    available: !narrow,
    open: open && !narrow,
    setOpen,
  };
}
