import { SettingsPanelIntent } from "@repo/api/src/types/settings-panel";

export const CLERK_ORGANIZATION_MEMBERS_PATH = "/organization-members";

export const MEMBERS_EMBED_START_PATH_BY_INTENT: Record<
  SettingsPanelIntent,
  string
> = {
  [SettingsPanelIntent.Invite]: CLERK_ORGANIZATION_MEMBERS_PATH,
  [SettingsPanelIntent.SyncPolicy]: CLERK_ORGANIZATION_MEMBERS_PATH,
  [SettingsPanelIntent.View]: CLERK_ORGANIZATION_MEMBERS_PATH,
};

export function resolveMembersEmbedStartHash(
  currentHash: string,
  intent: SettingsPanelIntent
): string | null {
  if (isClerkEmbedRouterFragment(currentHash)) {
    return null;
  }
  return `#${MEMBERS_EMBED_START_PATH_BY_INTENT[intent]}`;
}

export function isClerkEmbedRouterFragment(currentHash: string): boolean {
  return currentHash.startsWith("#/");
}
