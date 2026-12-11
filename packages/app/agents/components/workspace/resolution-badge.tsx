import type { ComponentResolvedState } from "@repo/api/src/types/agent-component";
import {
  type ComponentResolutionLabel,
  resolutionLabel,
} from "@repo/api/src/types/component-resolution";
import { Chip } from "@repo/design-system/components/ui/chip";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import {
  AlertTriangleIcon,
  CircleCheckIcon,
  CircleHelpIcon,
  CircleSlashIcon,
} from "lucide-react";
import type { ComponentType } from "react";

const TONE_VARIANT: Record<
  ComponentResolutionLabel["tone"],
  "success" | "muted" | "warning" | "destructive"
> = {
  positive: "success",
  neutral: "muted",
  warning: "warning",
  danger: "destructive",
};

const TONE_ICON: Record<
  ComponentResolutionLabel["tone"],
  ComponentType<{ className?: string }>
> = {
  positive: CircleCheckIcon,
  neutral: CircleHelpIcon,
  warning: AlertTriangleIcon,
  danger: CircleSlashIcon,
};

export function ResolutionBadge({
  resolvedState,
  observedDefinitionHash,
  currentDefinitionHash,
  normalizerContractVersion,
  className,
}: {
  resolvedState: ComponentResolvedState | string | null | undefined;
  observedDefinitionHash?: string | null;
  currentDefinitionHash?: string | null;
  normalizerContractVersion?: number | null;
  className?: string;
}) {
  const input = {
    resolvedState,
    observedDefinitionHash,
    currentDefinitionHash,
    normalizerContractVersion,
  };
  const meta = resolutionLabel(input);
  const Icon = TONE_ICON[meta.tone];

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Chip
            className={className}
            interactive
            size="sm"
            tabIndex={0}
            variant={TONE_VARIANT[meta.tone]}
          >
            <Icon aria-hidden="true" />
            {meta.label}
          </Chip>
        </TooltipTrigger>
        <TooltipContent>
          <p className="max-w-xs text-xs">{meta.description}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
