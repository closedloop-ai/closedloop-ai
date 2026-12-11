"use client";

import { GRID_CELL_SELECTOR } from "@repo/design-system/lib/grid-table-navigation";
import {
  buildCellKey,
  LEAD_CELL_COLUMN_KEY,
} from "@repo/design-system/lib/grid-table-v2-rows";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";

const ROVING_TAB_STOP_SELECTOR = `${GRID_CELL_SELECTOR}[tabindex="0"]`;

let lastOpenedSessionRowId: string | null = null;

export function rememberOpenedSessionRow(rowId: string): void {
  lastOpenedSessionRowId = rowId;
}

export function takeOpenedSessionRow(): string | null {
  const rowId = lastOpenedSessionRowId;
  lastOpenedSessionRowId = null;
  return rowId;
}

export const SESSIONS_FOCUS_RESTORATION_PENDING = {
  gateSettled: false,
  restoreFocus: false,
} as const;
export const SESSIONS_FOCUS_RESTORATION_ON = {
  gateSettled: true,
  restoreFocus: true,
} as const;
export const SESSIONS_FOCUS_RESTORATION_OFF = {
  gateSettled: true,
  restoreFocus: false,
} as const;

export function useSessionsFocusRestoration({
  gateSettled,
  pageIndex,
  pageSettled,
  regionRef,
  restoreFocus,
}: {
  gateSettled: boolean;
  pageIndex: number;
  pageSettled: boolean;
  regionRef: RefObject<HTMLElement | null>;
  restoreFocus: boolean;
}): string | undefined {
  const resumeRowId = useResumedRowId({
    gateSettled,
    pageIndex,
    pageSettled,
    restoreFocus,
  });
  const renderedPageRef = useRef(pageIndex);
  const focusWasInsideRef = useRef(false);
  const trackFocus = restoreFocus || !gateSettled;

  useLayoutEffect(() => {
    const region = regionRef.current;
    if (!(region && trackFocus)) {
      return;
    }
    const markInside = () => {
      focusWasInsideRef.current = true;
    };
    const markLeft = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (next instanceof Node && !region.contains(next)) {
        focusWasInsideRef.current = false;
      }
    };
    region.addEventListener("focusin", markInside);
    region.addEventListener("focusout", markLeft);
    return () => {
      region.removeEventListener("focusin", markInside);
      region.removeEventListener("focusout", markLeft);
    };
  }, [regionRef, trackFocus]);

  useLayoutEffect(() => {
    const turnedFrom = renderedPageRef.current;
    renderedPageRef.current = pageIndex;
    const region = regionRef.current;
    if (!(region && restoreFocus) || turnedFrom === pageIndex) {
      return;
    }
    if (!focusWasInsideRef.current) {
      return;
    }
    const owner = region.ownerDocument;
    const active = owner.activeElement;
    if (active !== null && active !== owner.body) {
      return;
    }
    region.querySelector<HTMLElement>(ROVING_TAB_STOP_SELECTOR)?.focus();
  }, [pageIndex, regionRef, restoreFocus]);

  if (resumeRowId === null) {
    return;
  }
  return buildCellKey(resumeRowId, LEAD_CELL_COLUMN_KEY);
}

export type SessionsFocusRestorationGate =
  | typeof SESSIONS_FOCUS_RESTORATION_OFF
  | typeof SESSIONS_FOCUS_RESTORATION_ON
  | typeof SESSIONS_FOCUS_RESTORATION_PENDING;

export function resolveSessionsFocusRestoration({
  enabled,
  isReady,
}: {
  enabled: boolean;
  isReady: boolean;
}): SessionsFocusRestorationGate {
  if (!isReady) {
    return SESSIONS_FOCUS_RESTORATION_PENDING;
  }
  if (enabled) {
    return SESSIONS_FOCUS_RESTORATION_ON;
  }
  return SESSIONS_FOCUS_RESTORATION_OFF;
}

function useResumedRowId({
  gateSettled,
  pageIndex,
  pageSettled,
  restoreFocus,
}: {
  gateSettled: boolean;
  pageIndex: number;
  pageSettled: boolean;
  restoreFocus: boolean;
}): string | null {
  const [resumeRowId, setResumeRowId] = useState<string | null>(null);
  const mountPageRef = useRef(pageIndex);
  const mountPageLatchedRef = useRef(pageSettled);
  const leftMountPageRef = useRef(false);
  const settledRef = useRef(false);
  const spentRef = useRef(false);
  const offeredRowIdRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (spentRef.current) {
      return;
    }
    if (mountPageLatchedRef.current) {
      if (pageIndex !== mountPageRef.current) {
        leftMountPageRef.current = true;
      }
    } else {
      mountPageRef.current = pageIndex;
      mountPageLatchedRef.current = pageSettled;
    }
    if (!gateSettled) {
      return;
    }
    if (leftMountPageRef.current) {
      spentRef.current = true;
      if (restoreFocus) {
        takeOpenedSessionRow();
      }
      if (offeredRowIdRef.current !== null) {
        offeredRowIdRef.current = null;
        setResumeRowId(null);
      }
      return;
    }
    if (settledRef.current) {
      return;
    }
    settledRef.current = true;
    const resumed = restoreFocus ? takeOpenedSessionRow() : null;
    if (resumed !== null) {
      offeredRowIdRef.current = resumed;
      setResumeRowId(resumed);
    }
  }, [gateSettled, pageIndex, pageSettled, restoreFocus]);

  return resumeRowId;
}
