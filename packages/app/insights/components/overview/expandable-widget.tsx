"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@repo/design-system/components/ui/dialog";
import { dispatchGraphReset } from "@repo/design-system/components/ui/primitives/graph-events";
import { cn } from "@repo/design-system/lib/utils";
import { Maximize2Icon } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";

const HOST_CARD_CLASS = "min-w-0";
const HOST_DIALOG_CLASS = "flex min-h-0 min-w-0 flex-1 flex-col";

const RADIX_TOOLTIP_OPEN_EVENT = "tooltip.open";

function dismissOpenTooltips(): void {
  if (globalThis.document === undefined) {
    return;
  }
  globalThis.document.dispatchEvent(new CustomEvent(RADIX_TOOLTIP_OPEN_EVENT));
}

export function ExpandableWidget({
  title,
  children,
  className,
  contentClassName,
  titleInContent = false,
}: {
  title: string;
  children:
    | ReactNode
    | ((props: {
        expand: () => void;
        collapse: () => void;
        isExpanded: boolean;
      }) => ReactNode);
  className?: string;
  contentClassName?: string;
  titleInContent?: boolean;
}) {
  const [open, setOpen] = useState(false);

  const handleOpenChange = useCallback((next: boolean) => {
    dismissOpenTooltips();
    dispatchGraphReset();
    setOpen(next);
  }, []);

  const hostCardClass = cn(HOST_CARD_CLASS, contentClassName);
  const hostCardClassRef = useRef(hostCardClass);
  hostCardClassRef.current = hostCardClass;

  const [host] = useState<HTMLDivElement | null>(() => {
    if (globalThis.document === undefined) {
      return null;
    }
    const node = globalThis.document.createElement("div");
    node.className = hostCardClassRef.current;
    return node;
  });
  const hydrated = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false
  );

  const cardSlotRef = useRef<HTMLDivElement | null>(null);

  const dialogSlotRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (!host) {
        return;
      }
      if (node) {
        host.className = HOST_DIALOG_CLASS;
        node.appendChild(host);
      } else if (cardSlotRef.current) {
        host.className = hostCardClassRef.current;
        cardSlotRef.current.appendChild(host);
      }
    },
    [host]
  );

  const setCardSlot = useCallback(
    (node: HTMLDivElement | null) => {
      cardSlotRef.current = node;
      if (host && node && host.parentNode === null) {
        host.className = hostCardClassRef.current;
        node.appendChild(host);
      }
    },
    [host]
  );

  const callerOwnsTrigger = typeof children === "function";
  const resolvedChildren = callerOwnsTrigger
    ? (
        children as (props: {
          expand: () => void;
          collapse: () => void;
          isExpanded: boolean;
        }) => ReactNode
      )({
        expand: () => handleOpenChange(true),
        collapse: () => handleOpenChange(false),
        isExpanded: open,
      })
    : children;

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <div className={cn("group relative min-w-0", className)}>
        <div className={cn("min-w-0", contentClassName)} ref={setCardSlot} />
        {callerOwnsTrigger ? null : (
          <WidgetExpandButton
            label={title}
            onClick={() => handleOpenChange(true)}
          />
        )}
      </div>
      {open ? (
        <DialogContent
          aria-describedby={undefined}
          className="flex h-[calc(100vh-4rem)] max-h-[calc(100vh-4rem)] w-[calc(100vw-4rem)] max-w-[calc(100vw-4rem)] flex-col gap-4 sm:max-w-[calc(100vw-4rem)]"
        >
          <DialogHeader className={titleInContent ? "sr-only" : undefined}>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <div
            className={cn(
              "group flex min-h-0 min-w-0 flex-1 flex-col overflow-auto",
              titleInContent && "pr-8"
            )}
            ref={dialogSlotRef}
          />
        </DialogContent>
      ) : null}
      {host && hydrated ? createPortal(resolvedChildren, host) : null}
    </Dialog>
  );
}

export function WidgetExpandButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      aria-label={`Expand ${label}`}
      className="absolute top-2 right-2 z-10 text-muted-foreground opacity-0 pointer-coarse:opacity-100 transition-opacity hover:text-foreground focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
      onClick={onClick}
      size="icon-sm"
      type="button"
      variant="ghost"
    >
      <Maximize2Icon aria-hidden="true" />
    </Button>
  );
}

function subscribeToNothing(): () => void {
  return () => undefined;
}
