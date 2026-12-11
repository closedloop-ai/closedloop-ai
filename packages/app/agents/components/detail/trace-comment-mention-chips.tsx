"use client";

import { AtSignIcon } from "lucide-react";

export type ResolvedMention = { id: string; label: string };

export function MentionChips({
  mentions,
}: Readonly<{ mentions: readonly ResolvedMention[] }>) {
  if (mentions.length === 0) {
    return null;
  }
  return (
    <div
      className="mt-1 flex flex-wrap gap-1"
      data-testid="trace-mention-chips"
    >
      {mentions.map((mention) => (
        <span
          className="inline-flex items-center gap-0.5 rounded-full bg-primary/10 px-1.5 py-0.5 font-medium text-[11px] text-primary"
          key={mention.id}
        >
          <AtSignIcon aria-hidden className="size-2.5" />
          {mention.label}
        </span>
      ))}
    </div>
  );
}
