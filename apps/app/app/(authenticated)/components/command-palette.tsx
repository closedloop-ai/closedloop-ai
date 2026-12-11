"use client";

import { INSIGHTS_FEATURE_FLAG_KEY } from "@repo/api/src/types/insights";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import {
  AGENTS_NAV_FEATURE_FLAG_KEY,
  INBOX_NAV_FEATURE_FLAG_KEY,
  MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY,
  TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import { MY_ARTIFACTS_NAV_PATH } from "@repo/app/shared/lib/my-artifacts-nav";
import { PRIMARY_NAV_DESTINATIONS } from "@repo/app/shared/lib/primary-nav-destinations";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@repo/design-system/components/ui/command";
import { normalizedEventKey } from "@repo/design-system/lib/keyboard-event-key";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { BarChart3, Landmark, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

type PaletteCommand = {
  id: string;
  title: string;
  icon: LucideIcon;
  href: string;
  keywords?: string[];
  featureFlag?: string;
};

const PALETTE_KEYWORDS_BY_PATH: Record<string, string[]> = {
  "/dashboard": ["home", "overview"],
  "/inbox": ["notifications"],
  [MY_ARTIFACTS_NAV_PATH]: ["tasks", "assigned"],
  "/sessions": ["agent", "runs"],
  "/branches": ["pr", "pull request"],
  "/documents": ["docs"],
};

const PRIMARY_NAV_COMMANDS: PaletteCommand[] = PRIMARY_NAV_DESTINATIONS.map(
  (destination) => ({
    id: destination.path,
    title: destination.title,
    icon: destination.icon,
    href: destination.path,
    keywords: PALETTE_KEYWORDS_BY_PATH[destination.path],
    featureFlag: destination.featureFlag,
  })
);

const PALETTE_EXTRA_COMMANDS: PaletteCommand[] = [
  {
    id: "insights",
    title: "Insights",
    icon: BarChart3,
    href: "/insights",
    featureFlag: INSIGHTS_FEATURE_FLAG_KEY,
  },
  {
    id: "token-capitalization",
    title: "Token capitalization",
    icon: Landmark,
    href: "/insights/token-capitalization",
    featureFlag: TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY,
  },
];

const NAVIGATION_COMMANDS: PaletteCommand[] = [
  ...PRIMARY_NAV_COMMANDS,
  ...PALETTE_EXTRA_COMMANDS,
];

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const buildOrgPath = useOrgPath();
  const { navigate } = useNavigation();

  const enabledByFlag: Record<string, boolean> = {
    [INBOX_NAV_FEATURE_FLAG_KEY]: useFeatureFlagEnabled(
      INBOX_NAV_FEATURE_FLAG_KEY
    ),
    [INSIGHTS_FEATURE_FLAG_KEY]: useFeatureFlagEnabled(
      INSIGHTS_FEATURE_FLAG_KEY
    ),
    [AGENTS_NAV_FEATURE_FLAG_KEY]: useFeatureFlagEnabled(
      AGENTS_NAV_FEATURE_FLAG_KEY
    ),
    [TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY]: useFeatureFlagEnabled(
      TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY
    ),
    [MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY]: useFeatureFlagEnabled(
      MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY
    ),
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        normalizedEventKey(event) === "k" &&
        (event.metaKey || event.ctrlKey)
      ) {
        event.preventDefault();
        setOpen((previous) => !previous);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const runCommand = useCallback(
    (href: string) => {
      setOpen(false);
      navigate(buildOrgPath(href));
    },
    [navigate, buildOrgPath]
  );

  const visibleCommands = NAVIGATION_COMMANDS.filter(
    (command) =>
      command.featureFlag === undefined || enabledByFlag[command.featureFlag]
  );

  return (
    <CommandDialog
      description="Quick switcher for the app's main pages."
      onOpenChange={setOpen}
      open={open}
      title="Command palette"
    >
      <CommandInput placeholder="Jump to a page…" />
      <CommandList>
        <CommandEmpty>No pages match</CommandEmpty>
        <CommandGroup heading="Pages">
          {visibleCommands.map((command) => (
            <CommandItem
              key={command.id}
              keywords={command.keywords}
              onSelect={() => runCommand(command.href)}
              value={command.title}
            >
              <command.icon />
              <span>{command.title}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
