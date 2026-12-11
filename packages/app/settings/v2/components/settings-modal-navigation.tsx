"use client";

import type { SettingsPanelId } from "@repo/api/src/types/settings-panel";
import { Button } from "@repo/design-system/components/ui/button";
import { Link } from "@repo/navigation/link";
import { XIcon } from "lucide-react";
import type { SettingsNavigationGroupModel } from "../lib/settings-navigation-model";
import type { SettingsPanelRegistry } from "../lib/settings-panel-registry";
import {
  type SettingsDismissal,
  SettingsDismissMode,
} from "./settings-dismissal";
import { SettingsNavigation } from "./settings-navigation";

export type SettingsModalNavigationProps = {
  groups: readonly SettingsNavigationGroupModel[];
  registry: SettingsPanelRegistry;
  activePanelId: SettingsPanelId | null;
  buildPanelHref: (panelId: SettingsPanelId) => string;
  dismissal: SettingsDismissal;
  closeHref: string;
  onDismiss: () => void;
};

const CLOSE_LABEL = "Close settings";

export function SettingsModalNavigation({
  groups,
  registry,
  activePanelId,
  buildPanelHref,
  dismissal,
  closeHref,
  onDismiss,
}: Readonly<SettingsModalNavigationProps>) {
  return (
    <aside className="flex min-h-0 flex-col gap-5 border-b bg-muted/20 p-3 md:border-r md:border-b-0">
      {dismissal.mode === SettingsDismissMode.Cold ? (
        <Button aria-label={CLOSE_LABEL} asChild size="icon" variant="ghost">
          <Link href={closeHref}>
            <XIcon aria-hidden="true" className="size-5" />
          </Link>
        </Button>
      ) : (
        <Button
          aria-label={CLOSE_LABEL}
          onClick={onDismiss}
          size="icon"
          type="button"
          variant="ghost"
        >
          <XIcon aria-hidden="true" className="size-5" />
        </Button>
      )}
      <div className="min-h-0 md:flex-1 md:overflow-y-auto">
        <SettingsNavigation
          activePanelId={activePanelId}
          buildPanelHref={buildPanelHref}
          groups={groups}
          registry={registry}
        />
      </div>
    </aside>
  );
}
