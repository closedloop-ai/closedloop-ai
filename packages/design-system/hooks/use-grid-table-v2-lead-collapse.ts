"use client";

import { parseGridTrackMinWidthsPx, splitGridTracks } from "@closedloop-ai/design-system/lib/column-fold";
import { resolveGridLeadCollapse } from "@closedloop-ai/design-system/lib/grid-table-v2-lead-collapse";
import type { GridTableV2LeadCollapse } from "@closedloop-ai/design-system/lib/grid-table-v2-types";
import { useRef } from "react";
import { useIsomorphicLayoutEffect } from "./use-isomorphic-layout-effect";

/** Paint one shared offset for every row while native scrolling owns motion. */
export function useGridTableV2LeadCollapse(
  config: GridTableV2LeadCollapse | undefined,
  leadTrackIndex: number,
  template: string
) {
  const headerRowRef = useRef<HTMLDivElement>(null);
  const scrollport = config?.scrollport;
  const collapsedWidth = config?.width;
  useIsomorphicLayoutEffect(() => {
    const header = headerRowRef.current;
    const grid = header?.parentElement;
    if (!(header && grid && scrollport && collapsedWidth !== undefined)) {
      return;
    }

    let frame = 0;
    let leadWidth = 0;
    let previous: ReturnType<typeof resolveGridLeadCollapse> | undefined;
    const paint = () => {
      frame = 0;
      const next = resolveGridLeadCollapse(
        leadWidth,
        scrollport.scrollLeft,
        collapsedWidth
      );
      if (next.width !== previous?.width) {
        grid.style.setProperty(COMPACT_WIDTH, `${next.width}px`);
      }
      if (next.shift !== previous?.shift) {
        grid.style.setProperty(SHIFT, `${next.shift}px`);
      }
      if (next.collapsed !== previous?.collapsed) {
        grid.toggleAttribute(COLLAPSED, next.collapsed);
      }
      if (next.shift !== previous?.shift || next.collapsed !== previous?.collapsed) {
        grid.toggleAttribute(SHIFTING, next.shift > 0 || next.collapsed);
      }
      previous = next;
    };
    const measure = () => {
      const computed = globalThis.getComputedStyle(header).gridTemplateColumns;
      const tracks = splitGridTracks(computed || template);
      leadWidth = parseGridTrackMinWidthsPx(tracks[leadTrackIndex] ?? "")?.[0] ?? 0;
      globalThis.cancelAnimationFrame(frame);
      paint();
    };
    const onScroll = () => {
      if (!frame) {
        frame = globalThis.requestAnimationFrame(paint);
      }
    };
    grid.setAttribute("data-grid-lead-collapse", "");
    const observer = new ResizeObserver(measure);
    observer.observe(scrollport);
    observer.observe(header);
    scrollport.addEventListener("scroll", onScroll, { passive: true });
    measure();
    return () => {
      observer.disconnect();
      scrollport.removeEventListener("scroll", onScroll);
      globalThis.cancelAnimationFrame(frame);
      grid.style.removeProperty(COMPACT_WIDTH);
      grid.style.removeProperty(SHIFT);
      grid.removeAttribute(SHIFTING);
      grid.removeAttribute(COLLAPSED);
      grid.removeAttribute("data-grid-lead-collapse");
    };
  }, [collapsedWidth, leadTrackIndex, scrollport, template]);
  return config ? headerRowRef : undefined;
}

const COMPACT_WIDTH = "--grid-lead-compact-width";
const SHIFT = "--grid-lead-shift";
const SHIFTING = "data-grid-lead-shifting";
const COLLAPSED = "data-grid-lead-collapsed";
