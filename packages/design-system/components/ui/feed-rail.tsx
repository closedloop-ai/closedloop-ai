"use client";

import { useMediaQuery } from "@closedloop-ai/design-system/hooks/use-media-query";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "./sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";

const NARROW_VIEWPORT_QUERY = "(max-width: 1024px)";
const MOBILE_VIEWPORT_QUERY = "(max-width: 639px)";
const NARROW_OVERLAY_WIDTH = 400;
const FEED_TAB_VALUE = "feed";

export const FeedRailMode = {
  Inline: "inline",
  Overlay: "overlay",
  Sheet: "sheet",
} as const;

export type FeedRailMode = (typeof FeedRailMode)[keyof typeof FeedRailMode];

type FeedRailProps = {
  visible: boolean;
  onClose: () => void;
  width: number;
  onWidthChange: (nextWidth: number) => void;
  feedPanel: ReactNode;
  mode?: FeedRailMode;
  title?: string;
};

export function FeedRail({
  visible,
  onClose,
  width,
  onWidthChange,
  feedPanel,
  mode = FeedRailMode.Inline,
  title,
}: Readonly<FeedRailProps>) {
  const label = title ?? "Feed";
  const description = title
    ? `${title} for this document.`
    : "Comments for this document.";
  const isNarrow = useMediaQuery(NARROW_VIEWPORT_QUERY);
  const isMobile = useMediaQuery(MOBILE_VIEWPORT_QUERY);

  const resizeHandlersRef = useRef<{
    onMove: (e: PointerEvent) => void;
    onUp: () => void;
  } | null>(null);

  const startResize = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = width;

      function onMove(moveEvent: PointerEvent) {
        onWidthChange(startWidth - (moveEvent.clientX - startX));
      }

      function onUp() {
        globalThis.window.removeEventListener("pointermove", onMove);
        globalThis.window.removeEventListener("pointerup", onUp);
        resizeHandlersRef.current = null;
      }

      resizeHandlersRef.current = { onMove, onUp };
      globalThis.window.addEventListener("pointermove", onMove);
      globalThis.window.addEventListener("pointerup", onUp);
    },
    [onWidthChange, width]
  );

  useEffect(() => {
    return () => {
      const handlers = resizeHandlersRef.current;
      if (handlers) {
        globalThis.window.removeEventListener("pointermove", handlers.onMove);
        globalThis.window.removeEventListener("pointerup", handlers.onUp);
      }
    };
  }, []);

  const resolvedMode = resolveFeedRailMode(mode, isMobile, isNarrow);

  if (!visible) {
    return null;
  }

  const railBody = (
    <FeedRailBody
      feedPanel={feedPanel}
      title={label}
      onStartResize={
        resolvedMode === FeedRailMode.Inline ? startResize : undefined
      }
    />
  );

  if (resolvedMode === FeedRailMode.Sheet) {
    return (
      <Sheet
        onOpenChange={(open) => {
          if (!open) {
            onClose();
          }
        }}
        open={visible}
      >
        <SheetContent
          className="flex max-h-[85vh] flex-col gap-0 p-0"
          side="bottom"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{label}</SheetTitle>
            <SheetDescription>{description}</SheetDescription>
          </SheetHeader>
          {railBody}
        </SheetContent>
      </Sheet>
    );
  }

  const isOverlay = resolvedMode === FeedRailMode.Overlay;

  return (
    <>
      {isOverlay ? (
        <button
          aria-label="Close feed rail"
          className="fixed inset-0 z-[var(--z-overlay)] bg-black/30"
          onClick={onClose}
          type="button"
        />
      ) : null}
      <aside
        className={
          isOverlay
            ? "fixed inset-y-0 right-0 z-[var(--z-modal)] flex flex-col border-l bg-background"
            : "relative flex shrink-0 flex-col border-l bg-background"
        }
        style={{ width: isOverlay ? NARROW_OVERLAY_WIDTH : width }}
      >
        {railBody}
      </aside>
    </>
  );
}

function FeedRailBody({
  feedPanel,
  onStartResize,
  title,
}: {
  feedPanel: ReactNode;
  onStartResize?: (event: React.PointerEvent<HTMLButtonElement>) => void;
  title: string;
}) {
  return (
    <>
      {onStartResize ? (
        <button
          aria-label="Resize feed rail"
          className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize hover:bg-primary/40"
          onPointerDown={onStartResize}
          type="button"
        />
      ) : null}
      <Tabs
        className="flex min-h-0 flex-1 flex-col gap-0"
        value={FEED_TAB_VALUE}
      >
        <header className="flex h-10 shrink-0 items-center border-b px-3">
          <TabsList aria-label="Feed mode">
            <TabsTrigger value={FEED_TAB_VALUE}>{title}</TabsTrigger>
          </TabsList>
        </header>
        <TabsContent
          className="flex min-h-0 flex-1 flex-col"
          value={FEED_TAB_VALUE}
        >
          {feedPanel}
        </TabsContent>
      </Tabs>
    </>
  );
}

function resolveFeedRailMode(
  mode: FeedRailMode,
  isMobile: boolean,
  isNarrow: boolean
): FeedRailMode {
  if (mode !== FeedRailMode.Inline) {
    return mode;
  }
  if (isMobile) {
    return FeedRailMode.Sheet;
  }
  if (isNarrow) {
    return FeedRailMode.Overlay;
  }
  return FeedRailMode.Inline;
}
