"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";
import { usePath } from "@repo/navigation/use-path";
import { WrenchIcon } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useIsDevModeOn } from "../../feature-flags/dev-mode/dev-mode-provider";
import { useIsMounted } from "../../hooks/use-is-mounted";
import { resetCheckedFeatureFlags } from "../lib/checked-feature-flags-store";
import { DEV_TOOLS_LABEL } from "../lib/dev-tools-copy";
import type { DevToolsRegistry } from "../lib/dev-tools-registry";
import { DEV_TOOLS_REGISTRY } from "../lib/dev-tools-sections";
import { DevToolsSectionPanel } from "./dev-tools-section-panel";

export function DevToolsOverlay({
  registry = DEV_TOOLS_REGISTRY,
}: {
  registry?: DevToolsRegistry;
}) {
  const isDevModeOn = useIsDevModeOn();
  const titleId = useId();
  useResetCheckedFeatureFlagsOnNavigation();
  const isMounted = useIsMounted();

  if (!(isMounted && isDevModeOn)) {
    return null;
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          aria-label={DEV_TOOLS_LABEL}
          className="fixed right-4 bottom-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom)+--spacing(4))] z-[var(--z-overlay)] md:bottom-4"
          size="icon"
          variant="outline"
        >
          <WrenchIcon aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-labelledby={titleId}
        className="flex max-h-(--radix-popover-content-available-height) w-md max-w-(--radix-popover-content-available-width) flex-col p-0"
        side="top"
      >
        <h2 className="border-b px-4 py-3 font-semibold text-sm" id={titleId}>
          {DEV_TOOLS_LABEL}
        </h2>
        <div className="flex max-h-128 min-h-0 flex-col gap-2 overflow-y-auto">
          {[...registry.values()].map((section) => (
            <DevToolsSectionPanel key={section.id} section={section} />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function useResetCheckedFeatureFlagsOnNavigation(): void {
  const path = usePath();
  const lastPath = useRef(path);
  useEffect(() => {
    if (lastPath.current !== path) {
      lastPath.current = path;
      resetCheckedFeatureFlags(path);
    }
  }, [path]);
}
