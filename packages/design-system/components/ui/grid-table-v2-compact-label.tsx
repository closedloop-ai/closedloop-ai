"use client";

import { useIsomorphicLayoutEffect } from "@closedloop-ai/design-system/hooks/use-isomorphic-layout-effect";
import { type ReactNode, useRef } from "react";

/** A visual alternate inside the same link. The original content names the link. */
export function GridTableV2CompactLabel({
  children,
  icon,
  className,
}: {
  children: string;
  icon?: ReactNode;
  className?: string;
}) {
  const slot = useRef<HTMLSpanElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  useIsomorphicLayoutEffect(() => {
    const box = slot.current;
    const text = label.current;
    if (!(box && text)) {
      return;
    }
    const measure = () => {
      const width = text.getBoundingClientRect().width;
      box.toggleAttribute(
        "data-grid-lead-label-fits",
        width > 0 && width <= box.getBoundingClientRect().width
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(text);
    measure();
    return () => {
      observer.disconnect();
      box.removeAttribute("data-grid-lead-label-fits");
    };
  }, []);
  return (
    <span aria-hidden="true" className={className} data-grid-lead-compact="" ref={slot}>
      {icon}
      <span data-grid-lead-compact-text="" ref={label}>{children}</span>
    </span>
  );
}
