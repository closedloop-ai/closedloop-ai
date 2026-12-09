"use client";

import { ChecklistItemId } from "@repo/api/src/types/onboarding";
import { Button } from "@repo/design-system/components/ui/button";
import { Card, CardContent } from "@repo/design-system/components/ui/card";
import { UserPlus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  CHECKLIST_LIST_SELECTOR,
  checklistItemSelector,
} from "./use-onboarding-checklist";

export const INVITE_SPOTLIGHT_ANCHOR_SELECTOR = checklistItemSelector(
  ChecklistItemId.InviteMembers
);

const SPOTLIGHT_PADDING = 8;
const CARD_GAP = 12;
const VIEWPORT_MARGIN = 12;
const CARD_WIDTH = 320;

type SpotlightRect = {
  top: number;
  left: number;
  width: number;
  height: number;
};

type InviteSpotlightProps = {
  readonly active: boolean;
  readonly onDismiss: () => void;
  readonly onInvite: () => void;
};

export function InviteSpotlight({
  active,
  onDismiss,
  onInvite,
}: InviteSpotlightProps) {
  const [rect, setRect] = useState<SpotlightRect | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [cardHeight, setCardHeight] = useState(0);

  useLayoutEffect(() => {
    const element = cardRef.current;
    if (element) {
      setCardHeight(element.getBoundingClientRect().height);
    }
  });

  useEffect(() => {
    if (!active) {
      setRect(null);
      return;
    }

    const element = document.querySelector(INVITE_SPOTLIGHT_ANCHOR_SELECTOR);
    if (!element) {
      setRect(null);
      return;
    }

    const measure = () => {
      const box = element.getBoundingClientRect();
      setRect({
        top: box.top,
        left: box.left,
        width: box.width,
        height: box.height,
      });
    };
    measure();

    let frame = 0;
    const scheduleMeasure = () => {
      if (frame !== 0) {
        return;
      }
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onDismiss();
      }
    };

    window.addEventListener("scroll", scheduleMeasure, true);
    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("keydown", onKeyDown);

    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(scheduleMeasure);
    observer?.observe(element);
    const list = document.querySelector(CHECKLIST_LIST_SELECTOR);
    if (list) {
      observer?.observe(list);
    }

    return () => {
      if (frame !== 0) {
        cancelAnimationFrame(frame);
      }
      observer?.disconnect();
      window.removeEventListener("scroll", scheduleMeasure, true);
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [active, onDismiss]);

  if (!(active && rect)) {
    return null;
  }

  const spotlight = {
    top: rect.top - SPOTLIGHT_PADDING,
    left: rect.left - SPOTLIGHT_PADDING,
    width: rect.width + SPOTLIGHT_PADDING * 2,
    height: rect.height + SPOTLIGHT_PADDING * 2,
  };

  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed z-40 rounded-md outline-2 outline-primary"
        style={{
          boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.5)",
          top: spotlight.top,
          left: spotlight.left,
          width: spotlight.width,
          height: spotlight.height,
        }}
      />
      <Card
        aria-label="Invite your team"
        className="pointer-events-auto fixed z-50 w-full max-w-xs shadow-lg"
        ref={cardRef}
        role="region"
        style={resolveCardPosition(spotlight, cardHeight)}
      >
        <CardContent className="space-y-3">
          <div className="flex items-center gap-2">
            <UserPlus className="size-4 text-primary" />
            <span className="font-semibold text-primary text-xs uppercase tracking-wide">
              Invite your team
            </span>
          </div>
          <p className="text-pretty text-muted-foreground text-sm leading-relaxed">
            Bring your teammates in so you can compare AI spend and output
            across the org.
          </p>
          <div className="flex items-center gap-2">
            <Button onClick={onDismiss} size="sm" variant="ghost">
              Maybe later
            </Button>
            <Button className="ml-auto" onClick={onInvite} size="sm">
              <UserPlus className="size-4" />
              Invite
            </Button>
          </div>
        </CardContent>
      </Card>
    </>
  );
}

function resolveCardPosition(
  spotlight: SpotlightRect,
  cardHeight: number
): { top: number; left: number } {
  const viewportHeight = window.innerHeight;
  const viewportWidth = window.innerWidth;

  const below = spotlight.top + spotlight.height + CARD_GAP;
  const above = spotlight.top - CARD_GAP - cardHeight;

  let top = below;
  if (below + cardHeight > viewportHeight - VIEWPORT_MARGIN) {
    top = above >= VIEWPORT_MARGIN ? above : below;
  }
  const maxTop = Math.max(
    VIEWPORT_MARGIN,
    viewportHeight - cardHeight - VIEWPORT_MARGIN
  );
  top = Math.min(Math.max(top, VIEWPORT_MARGIN), maxTop);

  const maxLeft = Math.max(
    VIEWPORT_MARGIN,
    viewportWidth - CARD_WIDTH - VIEWPORT_MARGIN
  );
  const left = Math.min(Math.max(spotlight.left, VIEWPORT_MARGIN), maxLeft);

  return { top, left };
}
