"use client";

import { type PointerEvent, useRef, useState } from "react";

export const SWIPE_START_PX = 8;
export const SWIPE_COMMIT_PX = 96;

export function useSwipeToDelete(onCommit: () => void) {
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const gesture = useRef<{ x: number; y: number; swiping: boolean } | null>(
    null
  );
  const latest = useRef(0);
  const swallowClick = useRef(false);

  const reset = () => {
    gesture.current = null;
    latest.current = 0;
    setDragging(false);
    setOffset(0);
  };

  return {
    offset,
    dragging,
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.pointerType === "mouse" && event.button !== 0) {
          return;
        }
        swallowClick.current = false;
        latest.current = 0;
        gesture.current = {
          x: event.clientX,
          y: event.clientY,
          swiping: false,
        };
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const current = gesture.current;
        if (!current) {
          return;
        }
        if (event.pointerType === "mouse" && event.buttons === 0) {
          reset();
          return;
        }
        const dx = event.clientX - current.x;
        const dy = event.clientY - current.y;
        if (!current.swiping) {
          if (Math.abs(dx) <= SWIPE_START_PX || Math.abs(dx) <= Math.abs(dy)) {
            return;
          }
          current.swiping = true;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          setDragging(true);
        }
        latest.current = Math.min(0, dx);
        setOffset(latest.current);
      },
      onPointerUp: () => {
        const current = gesture.current;
        const committed = latest.current <= -SWIPE_COMMIT_PX;
        swallowClick.current = Boolean(current?.swiping);
        reset();
        if (committed) {
          onCommit();
        }
      },
      onPointerCancel: reset,
      onClickCapture: (event: {
        stopPropagation: () => void;
        preventDefault: () => void;
      }) => {
        if (swallowClick.current) {
          swallowClick.current = false;
          event.stopPropagation();
          event.preventDefault();
        }
      },
    },
  };
}
