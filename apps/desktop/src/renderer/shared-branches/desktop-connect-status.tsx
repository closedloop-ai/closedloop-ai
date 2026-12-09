import type { DesktopGitHubConnectState } from "../components/branches/use-desktop-github-connect";
import {
  DesktopGitHubConnectSurface,
  desktopGitHubConnectMessage,
} from "./desktop-github-connect-copy";
import {
  DesktopStatusBanner,
  type DesktopStatusBannerVariant,
} from "./desktop-status-banner";

export type DesktopConnectStatusVariant = Exclude<
  DesktopGitHubConnectSurface,
  "panel"
>;

const LIST_BANNER_VARIANT: Record<
  DesktopConnectStatusVariant,
  DesktopStatusBannerVariant
> = {
  [DesktopGitHubConnectSurface.List]: "list",
  [DesktopGitHubConnectSurface.StalledList]: "list",
};

export function DesktopConnectStatus({
  state,
  variant,
}: {
  state: DesktopGitHubConnectState;
  variant: DesktopConnectStatusVariant;
}) {
  const content = desktopGitHubConnectMessage(state, variant);
  if (!content) {
    return null;
  }
  return (
    <DesktopStatusBanner
      tone={content.tone}
      variant={LIST_BANNER_VARIANT[variant]}
    >
      {content.message}
    </DesktopStatusBanner>
  );
}
