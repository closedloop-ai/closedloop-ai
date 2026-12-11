"use client";

import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@closedloop-ai/design-system/components/ui/popover";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { InfoIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ComponentProps, FocusEvent, ReactNode } from "react";

type InfoHintProps = {
  label: string;
  children: ReactNode;
  triggerClassName?: string;
  iconClassName?: string;
  align?: ComponentProps<typeof PopoverContent>["align"];
  side?: ComponentProps<typeof PopoverContent>["side"];
  sideOffset?: number;
  contentClassName?: string;
};

export function InfoHint({
  label,
  children,
  triggerClassName,
  iconClassName = "size-3.5",
  align = "start",
  side = "bottom",
  sideOffset = 0,
  contentClassName,
}: InfoHintProps) {
  const contentId = useId();
  const [openState, setOpenState] = useState({
    focus: false,
    hover: false,
    pinned: false,
  });
  const triggerClickShouldCloseRef = useRef(false);
  const open = openState.focus || openState.hover || openState.pinned;

  useEffect(() => {
    trackInputModality();
  }, []);

  const showTransientInfo = (reason: "focus" | "hover") => {
    setOpenState((currentState) => ({ ...currentState, [reason]: true }));
  };
  const hideTransientInfo = (reason: "focus" | "hover") => {
    setOpenState((currentState) => ({ ...currentState, [reason]: false }));
  };
  const togglePinnedInfo = (forceClose = false) =>
    setOpenState((currentState) => {
      if (forceClose || currentState.pinned) {
        return { focus: false, hover: false, pinned: false };
      }

      return { ...currentState, pinned: true };
    });
  const hideInfo = () =>
    setOpenState({ focus: false, hover: false, pinned: false });

  const handleTriggerClick = () => {
    const shouldClosePinnedInfo = triggerClickShouldCloseRef.current;
    triggerClickShouldCloseRef.current = false;
    togglePinnedInfo(shouldClosePinnedInfo);
  };

  const handlePointerDown = () => {
    triggerClickShouldCloseRef.current = openState.pinned;
  };

  const handleBlur = (event: FocusEvent<HTMLButtonElement>) => {
    const relatedTarget = event.relatedTarget;
    const nextTargetIsInside =
      relatedTarget instanceof Node &&
      event.currentTarget.contains(relatedTarget);

    if (!nextTargetIsInside) {
      hideTransientInfo("focus");
    }
  };

  return (
    <Popover onOpenChange={(nextOpen) => !nextOpen && hideInfo()} open={open}>
      <PopoverAnchor asChild>
        <button
          aria-controls={open ? contentId : undefined}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={label}
          className={cn(
            "inline-flex items-center justify-center px-1.5 text-muted-foreground/60 transition-colors hover:text-foreground",
            triggerClassName
          )}
          onBlur={handleBlur}
          onClick={handleTriggerClick}
          onFocus={() => {
            if (isKeyboardModality()) {
              showTransientInfo("focus");
            }
          }}
          onPointerDown={handlePointerDown}
          onPointerEnter={(event) => {
            if (event.pointerType !== "touch") {
              showTransientInfo("hover");
            }
          }}
          onPointerLeave={(event) => {
            if (event.pointerType !== "touch") {
              hideTransientInfo("hover");
            }
          }}
          type="button"
        >
          <InfoIcon className={iconClassName} />
        </button>
      </PopoverAnchor>
      <PopoverContent
        align={align}
        aria-label={label}
        className={contentClassName}
        id={contentId}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={hideInfo}
        onMouseEnter={() => showTransientInfo("hover")}
        onMouseLeave={() => hideTransientInfo("hover")}
        onOpenAutoFocus={(event) => event.preventDefault()}
        role="dialog"
        side={side}
        sideOffset={sideOffset}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

let keyboardModality = false;
let modalityListenersAttached = false;

function trackInputModality(): void {
  if (modalityListenersAttached || globalThis.document === undefined) {
    return;
  }
  modalityListenersAttached = true;
  globalThis.document.addEventListener(
    "keydown",
    () => {
      keyboardModality = true;
    },
    true
  );
  globalThis.document.addEventListener(
    "pointerdown",
    () => {
      keyboardModality = false;
    },
    true
  );
}

function isKeyboardModality(): boolean {
  return keyboardModality;
}
