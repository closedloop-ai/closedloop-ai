import {
  Tooltip,
  TooltipContent,
} from "@repo/design-system/components/ui/tooltip";
import type { ReactNode } from "react";

export const TRUNCATED_LABEL_CLASS = "min-w-0 truncate font-mono";

type TruncatedLabelTooltipProps = {
  trigger: ReactNode;
  fullValue: ReactNode;
  multiline?: boolean;
  mono?: boolean;
};

export function TruncatedLabelTooltip({
  trigger,
  fullValue,
  multiline = false,
  mono = true,
}: TruncatedLabelTooltipProps): ReactNode {
  const contentClass = [
    "max-w-xs break-words",
    multiline ? "whitespace-pre-line" : null,
    mono ? "font-mono" : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <Tooltip>
      {trigger}
      <TooltipContent className={contentClass}>{fullValue}</TooltipContent>
    </Tooltip>
  );
}
