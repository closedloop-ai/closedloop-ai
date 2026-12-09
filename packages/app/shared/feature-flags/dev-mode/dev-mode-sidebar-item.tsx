"use client";

import { Label } from "@repo/design-system/components/ui/label";
import { SidebarMenuItem } from "@repo/design-system/components/ui/sidebar";
import { Switch } from "@repo/design-system/components/ui/switch";
import { FlaskConicalIcon } from "lucide-react";
import { useId } from "react";
import { useIsMounted } from "../../hooks/use-is-mounted";
import {
  DEV_MODE_CONTROL_LABEL,
  DEV_MODE_CUSTOMER_VIEW_SCOPE_NOTE,
} from "./dev-mode-contract";
import {
  DEV_MODE_ESCAPE_TARGET_PROPS,
  focusDevModeEscapeTargetAfterTransition,
} from "./dev-mode-escape-focus";
import { useDevMode } from "./dev-mode-provider";

export function DevModeSidebarItem() {
  const { isDevModeAvailable, isDevModeEnabled, setDevModeEnabled } =
    useDevMode();
  const switchId = useId();
  const scopeNoteId = useId();
  const isMounted = useIsMounted();

  const handleCheckedChange = (checked: boolean) => {
    setDevModeEnabled(checked);
    focusDevModeEscapeTargetAfterTransition();
  };

  if (!(isMounted && isDevModeAvailable)) {
    return null;
  }

  return (
    <SidebarMenuItem className="px-2 py-1.5">
      <div className="flex items-center gap-2">
        <FlaskConicalIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <Label className="min-w-0 flex-1" htmlFor={switchId}>
          {DEV_MODE_CONTROL_LABEL}
        </Label>
        <Switch
          aria-describedby={scopeNoteId}
          checked={isDevModeEnabled}
          id={switchId}
          onCheckedChange={handleCheckedChange}
          {...DEV_MODE_ESCAPE_TARGET_PROPS}
        />
      </div>
      <p
        className="mt-1 text-muted-foreground text-xs leading-snug"
        id={scopeNoteId}
      >
        {DEV_MODE_CUSTOMER_VIEW_SCOPE_NOTE}
      </p>
    </SidebarMenuItem>
  );
}
