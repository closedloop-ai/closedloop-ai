import {
  SETTINGS_PANEL_LABEL,
  type SettingsPanelId,
} from "@repo/api/src/types/settings-panel";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { expect, within } from "storybook/test";
import { SettingsRouteRoot } from "@/app/(authenticated)/[orgSlug]/settings/settings-route-root";
import {
  resolveSettingsV2RouteState,
  SettingsRoutePresentation,
} from "@/app/(authenticated)/[orgSlug]/settings/settings-route-state";
import { DEFAULT_SETTINGS_TAB } from "@/app/(authenticated)/[orgSlug]/settings/settings-tabs";
import { LivePage } from "./live-page";
import { LIVE_ORG_SLUG, type LiveRoute } from "./live-route";

export const SETTINGS_PATH = "/settings";

export function settingsPanelRoute(panel: string): LiveRoute {
  return { path: `/${LIVE_ORG_SLUG}${SETTINGS_PATH}?panel=${panel}` };
}

export function SettingsLivePage() {
  const search = useSearchParamsValue();
  const params = Object.fromEntries(search.entries());
  return (
    <LivePage activePath={SETTINGS_PATH}>
      <SettingsRouteRoot
        initialTab={DEFAULT_SETTINGS_TAB}
        isAdmin
        presentation={SettingsRoutePresentation.Full}
        v2={resolveSettingsV2RouteState(params)}
      />
    </LivePage>
  );
}

export async function expectSettingsPanel(
  canvasElement: HTMLElement,
  panel: SettingsPanelId
) {
  const body = within(canvasElement.ownerDocument.body);
  const dialog = await body.findByRole("dialog", {}, { timeout: 10_000 });
  const entry = await within(dialog).findByRole("link", {
    name: SETTINGS_PANEL_LABEL[panel],
  });
  await expect(entry).toHaveAttribute("aria-current", "page");
}
