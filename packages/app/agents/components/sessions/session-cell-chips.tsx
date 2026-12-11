"use client";

import {
  OTHER_MODEL_PROVIDER,
  providerOf,
} from "@repo/app/insights/lib/model-provider";
import { Chip } from "@repo/design-system/components/ui/chip";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { cn } from "@repo/design-system/lib/utils";
import type { AutonomyTier } from "../../lib/autonomy";
import { getAutonomyShortLabel, getAutonomyTier } from "../../lib/autonomy";
import { resolveHarnessLabel } from "../../lib/harness-labels";

export function HarnessChip({ harness }: { harness: string }) {
  return (
    <Chip
      className="min-w-0"
      data-testid={SESSION_HARNESS_CHIP_TEST_ID}
      variant="outline"
    >
      <span className="truncate">{resolveHarnessLabel(harness)}</span>
    </Chip>
  );
}

export function ModelChip({ model }: { model: string }) {
  const { indicatorClassName, providerLabel } =
    resolveSessionModelCellPresentation(model);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Chip
          className="min-w-0 gap-1.5"
          data-testid={SESSION_MODEL_CHIP_TEST_ID}
          interactive
          tabIndex={0}
          variant="outline"
        >
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full bg-current",
              indicatorClassName
            )}
          />
          <span className="truncate">{model}</span>
        </Chip>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs break-words">
        {`${providerLabel} · ${model}`}
      </TooltipContent>
    </Tooltip>
  );
}

export function AutonomyChip({ autonomy }: { autonomy: number }) {
  const tier = getAutonomyTier(autonomy);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Chip
          className={SESSION_AUTONOMY_TIER_LABEL_CLASS[tier]}
          data-testid={SESSION_AUTONOMY_CHIP_TEST_ID}
          interactive
          tabIndex={0}
          variant={SESSION_AUTONOMY_TIER_CHIP_VARIANT[tier]}
        >
          {getAutonomyShortLabel(autonomy)}
        </Chip>
      </TooltipTrigger>
      <TooltipContent>{`Autonomy score ${autonomy} of 100`}</TooltipContent>
    </Tooltip>
  );
}

const SESSION_MODEL_PROVIDER_DOT_CLASS: Readonly<Record<string, string>> = {
  Anthropic: "text-primary",
  OpenAI: "text-success",
  Google: "text-info",
};

const SESSION_MODEL_PROVIDER_DOT_FALLBACK_CLASS = "text-muted-foreground";

const SESSION_UNKNOWN_PROVIDER_TOOLTIP_LABEL = "Model";

const SESSION_AUTONOMY_TIER_CHIP_VARIANT: Readonly<
  Record<AutonomyTier, "success" | "info" | "muted">
> = {
  high: "success",
  mixed: "info",
  guided: "muted",
  unknown: "muted",
};

const SESSION_AUTONOMY_TIER_LABEL_CLASS: Readonly<
  Record<AutonomyTier, string>
> = {
  high: "text-success-foreground",
  mixed: "text-info-foreground",
  guided: "",
  unknown: "",
};

export function resolveSessionModelCellPresentation(model: string): {
  indicatorClassName: string;
  providerLabel: string;
} {
  const attributed = providerOf(model);
  return {
    indicatorClassName:
      SESSION_MODEL_PROVIDER_DOT_CLASS[attributed] ??
      SESSION_MODEL_PROVIDER_DOT_FALLBACK_CLASS,
    providerLabel:
      attributed === OTHER_MODEL_PROVIDER
        ? SESSION_UNKNOWN_PROVIDER_TOOLTIP_LABEL
        : attributed,
  };
}

export const SESSION_HARNESS_CHIP_TEST_ID = "session-harness-chip";
export const SESSION_MODEL_CHIP_TEST_ID = "session-model-chip";
export const SESSION_AUTONOMY_CHIP_TEST_ID = "session-autonomy-chip";
