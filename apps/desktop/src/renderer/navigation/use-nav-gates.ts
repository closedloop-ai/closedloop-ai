import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import {
  INBOX_NAV_FEATURE_FLAG_KEY,
  MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY,
  YOUR_TEAMS_NAV_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import {
  SHELL_NAVIGATION_ITEMS,
  ShellNavigationGateKind,
  ShellNavigationRouteId,
  ShellNavigationSurface,
} from "@repo/app/shared/lib/shell-navigation-contract";
import { useMemo } from "react";
import { DesktopAuthStatus } from "../../shared/contracts";
import { DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY } from "../../shared/desktop-docs-help-flag";
import { DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY } from "../../shared/feature-flags";
import { DESKTOP_LABS_NAV_FEATURE_FLAG_KEY } from "../../shared/feature-flags-labs-detail";
import { useDesktopFeatureFlagsResolved } from "../feature-flags/desktop-feature-flag-provider";
import { useDesktopAuthOptional } from "../shared-agent-sessions/desktop-auth-provider";
import { NavSection, navItemsForSection, navSectionFor } from "./nav-config";
import { DESKTOP_SHELL_ROUTE_NAV_IDS, NavId } from "./route-table";

export type DesktopNavGates = {
  labsItemGates: Readonly<Record<string, boolean>>;
  agentsFlagOn: boolean;
  closedItemOutcomeFor: (pageId: NavId) => LabsPageOutcome;
  labsNavOn: boolean;
  desktopFlagsResolved: boolean;
  hiddenNavIds: NavId[];
};

export function useDesktopNavGates(): DesktopNavGates {
  const docsHelpFlagOn = useFeatureFlagEnabled(
    DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY
  );
  const agentsFlagOn = useFeatureFlagEnabled(
    DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY
  );
  const labsNavOn = useFeatureFlagEnabled(DESKTOP_LABS_NAV_FEATURE_FLAG_KEY);
  const desktopFlagsResolved = useDesktopFeatureFlagsResolved();
  const signedIn =
    useDesktopAuthOptional()?.state.status === DesktopAuthStatus.Authenticated;

  const yourTeamsFlagOn = useFeatureFlagEnabled(
    YOUR_TEAMS_NAV_FEATURE_FLAG_KEY
  );

  const inboxFlagOn = useFeatureFlagEnabled(INBOX_NAV_FEATURE_FLAG_KEY);

  const myArtifactsFlagOn = useFeatureFlagEnabled(
    MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY
  );

  const labsItemGates = useMemo<Readonly<Record<string, boolean>>>(
    () => ({
      [DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY]: agentsFlagOn,
      [DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY]: docsHelpFlagOn,
      [INBOX_NAV_FEATURE_FLAG_KEY]: inboxFlagOn,
      [MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY]: myArtifactsFlagOn,
      [YOUR_TEAMS_NAV_FEATURE_FLAG_KEY]: yourTeamsFlagOn,
    }),
    [
      agentsFlagOn,
      docsHelpFlagOn,
      inboxFlagOn,
      myArtifactsFlagOn,
      yourTeamsFlagOn,
    ]
  );

  const hiddenNavIds = useMemo<NavId[]>(() => {
    const hidden: NavId[] = [];
    if (!docsHelpFlagOn) {
      hidden.push(NavId.Help);
    }
    if (!inboxFlagOn) {
      hidden.push(NavId.Inbox);
    }
    if (!agentsFlagOn) {
      hidden.push(NavId.Agents);
    }
    if (!labsNavOn) {
      hidden.push(...navItemsForSection(NavSection.Labs).map((e) => e.id));
    }
    if (!signedIn) {
      hidden.push(...SIGNED_IN_ONLY_NAV_IDS);
    }
    return hidden;
  }, [docsHelpFlagOn, agentsFlagOn, labsNavOn, inboxFlagOn, signedIn]);

  return {
    labsItemGates,
    agentsFlagOn,
    closedItemOutcomeFor: resolveClosedLabsItemOutcome,
    labsNavOn,
    desktopFlagsResolved,
    hiddenNavIds,
  };
}

export const LabsPageOutcome = {
  Render: "render",
  Unmount: "unmount",
  Blank: "blank",
  Redirect: "redirect",
  Hold: "hold",
} as const;
export type LabsPageOutcome =
  (typeof LabsPageOutcome)[keyof typeof LabsPageOutcome];

export function resolveLabsPageOutcome({
  pageId,
  active,
  labsNavOn,
  labsItemOn = true,
  desktopFlagsResolved,
  closedItemOutcome = LabsPageOutcome.Redirect,
}: {
  pageId: NavId;
  active: boolean;
  labsNavOn: boolean;
  labsItemOn?: boolean;
  desktopFlagsResolved: boolean;
  closedItemOutcome?: LabsPageOutcome;
}): LabsPageOutcome {
  const inLabs = navSectionFor(pageId) === NavSection.Labs;
  const containerOn = labsNavOn || !inLabs;
  const itemGated =
    inLabs || DESKTOP_LABS_ITEM_GATE_KEY_BY_NAV_ID[pageId] !== undefined;
  if (containerOn && (labsItemOn || !itemGated)) {
    return LabsPageOutcome.Render;
  }
  if (!active) {
    return LabsPageOutcome.Unmount;
  }
  if (!desktopFlagsResolved) {
    return LabsPageOutcome.Hold;
  }
  return containerOn ? closedItemOutcome : LabsPageOutcome.Redirect;
}

export function useDocsHelpSurfaceEnabled(): boolean {
  const docsHelpFlagOn = useFeatureFlagEnabled(
    DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY
  );
  const labsNavOn = useFeatureFlagEnabled(DESKTOP_LABS_NAV_FEATURE_FLAG_KEY);
  return docsHelpFlagOn && labsNavOn;
}

export function resolveLabsItemGate({
  labsItemGates,
  pageId,
}: Pick<DesktopNavGates, "labsItemGates"> & {
  pageId: NavId;
}): boolean {
  const key = DESKTOP_LABS_ITEM_GATE_KEY_BY_NAV_ID[pageId];
  if (key === undefined) {
    return true;
  }
  return labsItemGates[key] === true;
}

const DESKTOP_LABS_ITEM_GATE_KEY_BY_NAV_ID: Readonly<
  Partial<Record<NavId, string>>
> = buildDesktopLabsItemGateKeys();

function buildDesktopLabsItemGateKeys(): Partial<Record<NavId, string>> {
  const keys: Partial<Record<NavId, string>> = {};
  for (const item of SHELL_NAVIGATION_ITEMS) {
    const gate = item.gates?.[ShellNavigationSurface.Desktop]?.find(
      (candidate) => candidate.kind === ShellNavigationGateKind.DesktopLabsItem
    );
    const navId = item.routeId
      ? DESKTOP_SHELL_ROUTE_NAV_IDS[item.routeId]
      : null;
    if (gate?.key !== undefined && navId !== null) {
      keys[navId] = gate.key;
    }
  }
  return keys;
}

const LABS_ITEM_BLANK_WHEN_CLOSED_NAV_IDS: readonly NavId[] = [NavId.Help];

function resolveClosedLabsItemOutcome(pageId: NavId): LabsPageOutcome {
  return LABS_ITEM_BLANK_WHEN_CLOSED_NAV_IDS.includes(pageId)
    ? LabsPageOutcome.Blank
    : LabsPageOutcome.Redirect;
}

export const SIGNED_IN_ONLY_NAV_IDS: readonly NavId[] = [
  ShellNavigationRouteId.Documents,
  ShellNavigationRouteId.Inbox,
  ShellNavigationRouteId.Issues,
].flatMap((routeId) => {
  const navId: NavId | null = DESKTOP_SHELL_ROUTE_NAV_IDS[routeId];
  return navId === null ? [] : [navId];
});
