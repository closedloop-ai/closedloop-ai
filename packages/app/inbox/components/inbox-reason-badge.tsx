"use client";

import type { NotificationType } from "@repo/api/src/types/notification";
import { Badge } from "@repo/design-system/components/ui/badge";
import { cn } from "@repo/design-system/lib/utils";
import { tagChipClassName } from "../../shared/components/tag-chip";
import {
  INBOX_REASON_TONES,
  REPLIES_TAG_TONE,
} from "../lib/inbox-reason-colors";

export function InboxReasonBadge({
  label,
  type,
}: {
  label: string;
  type: NotificationType;
}) {
  const tag = INBOX_REASON_TONES[type];
  return tag === REPLIES_TAG_TONE ? (
    <Badge variant="secondary">{label}</Badge>
  ) : (
    <Badge
      className={cn(tagChipClassName(tag), "border-transparent")}
      variant="outline"
    >
      {label}
    </Badge>
  );
}
