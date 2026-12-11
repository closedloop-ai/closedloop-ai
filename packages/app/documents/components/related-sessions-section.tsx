"use client";

import { PROVENANCE_RELATIONSHIP_KIND_LABELS } from "@repo/api/src/types/provenance-relationship";
import type { RelatedSessionSummary } from "@repo/api/src/types/related-session";
import { formatDateTime } from "@repo/app/shared/lib/date-utils";
import { getUserDisplayName } from "@repo/app/shared/lib/user-utils";
import { UNTITLED_SESSION_LABEL } from "@repo/collaboration/shared/notification-labels";
import { CollapsibleSection } from "@repo/design-system/components/ui/collapsible-section";
import { useState } from "react";
import { useRelatedSessions } from "../hooks/use-related-sessions";
import {
  RELATED_SESSIONS_EMPTY_MESSAGE,
  RELATED_SESSIONS_ERROR_MESSAGE,
  RELATED_SESSIONS_LOADING_MESSAGE,
  RELATED_SESSIONS_SECTION_TITLE,
} from "../lib/related-sessions-labels";
import {
  RelatedSessionsCell,
  type RelatedSessionsCellItem,
} from "./related-sessions-cell";

export function RelatedSessionsSection({
  artifactId,
  now,
}: Readonly<{ artifactId: string; now?: Date | number }>) {
  const [open, setOpen] = useState(false);
  const { data, isLoading, isError } = useRelatedSessions(artifactId, open);

  return (
    <CollapsibleSection
      onOpenChange={setOpen}
      open={open}
      title={RELATED_SESSIONS_SECTION_TITLE}
    >
      <RelatedSessionsBody
        isError={isError}
        isLoading={isLoading}
        items={data?.items}
        now={now}
        total={data?.total}
      />
    </CollapsibleSection>
  );
}

function RelatedSessionsBody({
  isError,
  isLoading,
  items,
  now,
  total,
}: Readonly<{
  isError: boolean;
  isLoading: boolean;
  items?: readonly RelatedSessionSummary[];
  now?: Date | number;
  total?: number;
}>) {
  if (isError) {
    return (
      <p className="text-destructive text-sm" role="alert">
        {RELATED_SESSIONS_ERROR_MESSAGE}
      </p>
    );
  }
  if (isLoading || items === undefined) {
    return (
      <p aria-live="polite" className="text-muted-foreground text-sm">
        {RELATED_SESSIONS_LOADING_MESSAGE}
      </p>
    );
  }
  if (items.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {RELATED_SESSIONS_EMPTY_MESSAGE}
      </p>
    );
  }
  return (
    <RelatedSessionsCell
      items={items.map(toRelatedSessionsCellItem)}
      now={now}
      total={total}
    />
  );
}

export function toRelatedSessionsCellItem(
  session: RelatedSessionSummary
): RelatedSessionsCellItem {
  return {
    id: session.sessionArtifactId,
    label: session.name ?? session.slug ?? UNTITLED_SESSION_LABEL,
    ownerName: session.owner ? getUserDisplayName(session.owner) : null,
    ownerAvatarUrl: session.owner?.avatarUrl ?? null,
    status: session.status,
    occurredAt: session.contributedAt,
    relationshipLabel: PROVENANCE_RELATIONSHIP_KIND_LABELS[session.kind],
    occurredAtLabel: formatDateTime(session.contributedAt),
  };
}
