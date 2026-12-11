import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import { resolveArtifactStatusMark } from "@repo/app/shared/lib/artifact-status-appearance";
import { StatusAppearanceIcon } from "@repo/design-system/components/ui/status-icon-primitives";
import { BotIcon, CircleDotIcon, SignalIcon, UserIcon } from "lucide-react";
import type { ReactNode } from "react";
import { SessionGroupBy } from "../../lib/session-grouping";

export const SESSION_GROUP_ICONS: Record<SessionGroupBy, ReactNode> = {
  [SessionGroupBy.None]: null,
  [SessionGroupBy.Status]: (
    <CircleDotIcon className="size-4 text-muted-foreground" />
  ),
  [SessionGroupBy.Harness]: (
    <BotIcon className="size-4 text-muted-foreground" />
  ),
  [SessionGroupBy.Owner]: <UserIcon className="size-4 text-muted-foreground" />,
  [SessionGroupBy.Priority]: (
    <SignalIcon className="size-4 text-muted-foreground" />
  ),
};

export function SessionStatusGroupIcon({
  rawStatus,
  status,
}: Readonly<{ rawStatus?: string | null; status: string }>) {
  const facet = sessionStatusFacet(status, rawStatus);
  return (
    <StatusAppearanceIcon
      appearance={resolveArtifactStatusMark(facet).appearance}
      aria-hidden="true"
      label={artifactStatusLabel(facet)}
      size={16}
    />
  );
}
