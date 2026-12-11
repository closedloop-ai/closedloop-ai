"use client";

import {
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/design-system/components/ui/toggle-group";
import { type RefObject, useEffect, useRef } from "react";

export const PROJECT_TAB_VALUES = [
  "overview",
  "all",
  "documents",
  "issues",
  "plans",
  "branches",
] as const;

export type ProjectTab = (typeof PROJECT_TAB_VALUES)[number];

export function ProjectTabsToggle({
  activeTab,
  focusMemory,
  onTabChange,
}: {
  activeTab: ProjectTab;
  focusMemory?: RefObject<boolean>;
  onTabChange: (tab: ProjectTab) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusMemory?.current) {
      rootRef.current
        ?.querySelector<HTMLElement>('[aria-checked="true"]')
        ?.focus();
    }
  }, [focusMemory]);
  return (
    <ToggleGroup
      aria-label="Filter by artifact type"
      className="max-w-full flex-wrap"
      onBlur={(event) => {
        const next = event.relatedTarget;
        const staysInside =
          next instanceof Node && event.currentTarget.contains(next);
        if (focusMemory && !staysInside) {
          focusMemory.current = false;
        }
      }}
      onFocus={() => {
        if (focusMemory) {
          focusMemory.current = true;
        }
      }}
      onValueChange={(value) => {
        const tab = PROJECT_TAB_VALUES.find((candidate) => candidate === value);
        if (tab) {
          onTabChange(tab);
        }
      }}
      ref={rootRef}
      size="sm"
      type="single"
      value={activeTab}
      variant="outline"
    >
      {PROJECT_TAB_VALUES.map((tab) => (
        <ToggleGroupItem key={tab} value={tab}>
          {projectTabLabel(tab)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function projectTabLabel(tab: ProjectTab): string {
  switch (tab) {
    case "all":
      return "All Artifacts";
    case "overview":
      return "Overview";
    case "documents":
      return "PRDs";
    case "issues":
      return "Issues";
    case "plans":
      return "Plans";
    case "branches":
      return "Branches";
    default: {
      const exhaustive: never = tab;
      return exhaustive;
    }
  }
}
