"use client";

import { Badge } from "@repo/design-system/components/ui/badge";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { InfoIcon } from "lucide-react";
import type { ApiKeyScopeDisplay } from "../lib/api-key-scope-display";

export function ApiKeyScopeCell({
  scope,
}: Readonly<{ scope: ApiKeyScopeDisplay }>) {
  if (scope.variant === null) {
    return <span className="text-muted-foreground text-sm">{scope.label}</span>;
  }
  if (scope.tooltip === undefined) {
    return <Badge variant={scope.variant}>{scope.label}</Badge>;
  }
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          aria-label={`${scope.label} scope — what this means`}
          className={`cursor-help rounded-full ${CHIP_FOCUS_RING_CLASS}`}
          type="button"
        >
          <Badge variant={scope.variant}>
            {scope.label}
            <InfoIcon aria-hidden="true" />
          </Badge>
        </TooltipTrigger>
        <TooltipContent>{scope.tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
