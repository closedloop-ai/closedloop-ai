import { isReadSource, ReadSource } from "@repo/api/src/types/read-source";
import {
  Badge,
  type BadgeProps,
} from "@repo/design-system/components/ui/badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";

type ReadSourcePresentation = {
  label: string;
  tone: BadgeProps["variant"];
  description: string;
};

const READ_SOURCE_PRESENTATION: Record<ReadSource, ReadSourcePresentation> = {
  [ReadSource.Local]: {
    label: "Local",
    tone: "muted",
    description: "Showing the data stored on this device.",
  },
  [ReadSource.Cloud]: {
    label: "Cloud",
    tone: "info",
    description: "Showing the data synced to your workspace.",
  },
  [ReadSource.Fallback]: {
    label: "Fallback",
    tone: "warning",
    description:
      "We couldn't reach this device or your workspace, so this is a best-effort view and may be incomplete.",
  },
};

export type ReadSourceBadgeProps = {
  readSource: ReadSource | undefined;
  surfaceLabel?: string;
  detail?: string;
  className?: string;
};

export function ReadSourceBadge({
  readSource,
  surfaceLabel,
  detail,
  className,
}: ReadSourceBadgeProps) {
  if (!isReadSource(readSource)) {
    return null;
  }

  const presentation = READ_SOURCE_PRESENTATION[readSource];
  const scoped = describeReadSource(readSource, surfaceLabel);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge
          className={className}
          data-read-source={readSource}
          data-read-source-detail={detail}
          data-testid="read-source-badge"
          variant={presentation.tone}
        >
          {presentation.label}
        </Badge>
      </TooltipTrigger>
      <TooltipContent>
        {detail ? (
          <>
            <span className="block">{detail}</span>
            <span className="mt-1 block text-[0.9em] opacity-70">{scoped}</span>
          </>
        ) : (
          scoped
        )}
      </TooltipContent>
    </Tooltip>
  );
}

export function describeReadSource(
  readSource: ReadSource,
  surfaceLabel?: string
): string {
  const { description } = READ_SOURCE_PRESENTATION[readSource];
  if (!surfaceLabel) {
    return description;
  }
  return `${surfaceLabel[0].toUpperCase()}${surfaceLabel.slice(1)}: ${description}`;
}
