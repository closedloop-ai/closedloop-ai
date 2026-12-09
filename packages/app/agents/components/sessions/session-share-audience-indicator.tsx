"use client";

import { ShareAudience } from "@repo/app/shared/lib/share-audience";
import { Badge } from "@repo/design-system/components/ui/badge";
import { cn } from "@repo/design-system/lib/utils";
import { Building2Icon, CircleHelpIcon, LockIcon } from "lucide-react";

export const SessionShareAudienceState = {
  ...ShareAudience,
  Unknown: "unknown",
} as const;
export type SessionShareAudienceState =
  (typeof SessionShareAudienceState)[keyof typeof SessionShareAudienceState];

export function resolveSessionShareAudienceState(
  audience: string | null | undefined
): SessionShareAudienceState {
  return isShareAudience(audience)
    ? audience
    : SessionShareAudienceState.Unknown;
}

const SHARE_AUDIENCES: readonly unknown[] = Object.values(ShareAudience);

function isShareAudience(value: unknown): value is ShareAudience {
  return SHARE_AUDIENCES.includes(value);
}

const AUDIENCE_ICON = {
  [SessionShareAudienceState.OnlyMe]: LockIcon,
  [SessionShareAudienceState.Organization]: Building2Icon,
  [SessionShareAudienceState.Unknown]: CircleHelpIcon,
} as const;

export type SessionShareAudienceIndicatorCopy = {
  label: string;
  audienceLabel: Record<SessionShareAudienceState, string>;
};

export type SessionShareAudienceIndicatorProps = {
  audience: SessionShareAudienceState;
  copy: SessionShareAudienceIndicatorCopy;
  className?: string;
};

export function SessionShareAudienceIndicator({
  audience,
  copy,
  className,
}: Readonly<SessionShareAudienceIndicatorProps>) {
  const Icon = AUDIENCE_ICON[audience];
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 text-xs", className)}
      data-audience={audience}
      data-testid="session-share-audience"
    >
      <span className="text-muted-foreground">{copy.label}</span>
      <Badge
        variant={
          audience === SessionShareAudienceState.Unknown ? "muted" : "neutral"
        }
      >
        <Icon aria-hidden="true" />
        {copy.audienceLabel[audience]}
      </Badge>
    </span>
  );
}
