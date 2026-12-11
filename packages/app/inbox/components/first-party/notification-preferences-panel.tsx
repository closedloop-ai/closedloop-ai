"use client";

import {
  NOTIFICATION_POLICY,
  NotificationCategory,
  type NotificationType,
} from "@repo/api/src/types/notification";
import { Switch } from "@repo/design-system/components/ui/switch";
import type { ReactNode } from "react";
import type { InboxCopy } from "../../lib/inbox-copy";

export type NotificationPreferencesPanelProps = {
  stored: ReadonlyMap<NotificationType, boolean>;
  copy: Pick<InboxCopy, "reasons" | "preferences">;
  onChange: (type: NotificationType, enabled: boolean) => void;
  scopeControl?: ReactNode;
};

const CATEGORIES = Object.values(NotificationCategory);
const TYPES = Object.keys(NOTIFICATION_POLICY) as NotificationType[];

export function NotificationPreferencesPanel({
  stored,
  copy,
  onChange,
  scopeControl,
}: NotificationPreferencesPanelProps) {
  return (
    <div className="flex flex-col gap-6 p-4">
      {scopeControl}
      {CATEGORIES.map((category) => (
        <section
          aria-label={copy.preferences.categories[category] ?? category}
          key={category}
        >
          {copy.preferences.categories[category] ? (
            <h3 className="mb-2 font-medium text-sm">
              {copy.preferences.categories[category]}
            </h3>
          ) : null}
          <ul className="flex flex-col divide-y rounded-md border">
            {TYPES.filter(
              (type) => NOTIFICATION_POLICY[type].category === category
            ).map((type) => {
              const locked = !NOTIFICATION_POLICY[type].canDisable;
              const label = copy.reasons[type];
              return (
                <li
                  className="flex items-center justify-between gap-4 px-3 py-2"
                  key={type}
                >
                  <span className="text-sm">{label}</span>
                  <Switch
                    aria-label={label}
                    checked={locked ? true : (stored.get(type) ?? true)}
                    disabled={locked}
                    onCheckedChange={(enabled) => onChange(type, enabled)}
                  />
                </li>
              );
            })}
          </ul>
          {category === NotificationCategory.Direct &&
          copy.preferences.lockedExplanation ? (
            <p className="mt-2 text-muted-foreground text-xs">
              {copy.preferences.lockedExplanation}
            </p>
          ) : null}
        </section>
      ))}
    </div>
  );
}
