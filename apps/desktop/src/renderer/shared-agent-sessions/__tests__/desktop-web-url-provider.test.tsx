import {
  useShellOpensNewTab,
  useWebUrl,
} from "@repo/app/shared/components/web-url-provider";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../shared/contracts";
import { DesktopWebUrlProvider } from "../desktop-web-url-provider";

/**
 * ISS-14491 D (Daveth Oakhurst, 2026-11-24): Desktop has no tabs, so the shared
 * row menu's Open in new tab, which reads this provider, is hidden on every
 * Desktop list, while Copy link still gets the row's web address.
 */

vi.mock("../desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    state: { status: DesktopAuthStatus.Authenticated, userId: "user-1" },
  }),
}));
vi.mock("../use-desktop-identity", () => ({
  useDesktopIdentity: () => ({
    identity: { organizationSlug: "acme" },
    isResolved: true,
  }),
}));
vi.mock("../use-web-app-origin", () => ({
  useWebAppOrigin: () => ({ origin: "https://app.test", isResolved: true }),
}));

function LinkCapability() {
  const webUrl = useWebUrl()("/sessions/s-1");
  return (
    <dl>
      <dt>web address</dt>
      <dd data-testid="web-address">{webUrl}</dd>
      <dt>opens a new tab</dt>
      <dd data-testid="new-tab">{String(useShellOpensNewTab())}</dd>
    </dl>
  );
}

describe("DesktopWebUrlProvider", () => {
  it("D resolves the row's web address and reports a shell without tabs", () => {
    render(
      <DesktopWebUrlProvider>
        <LinkCapability />
      </DesktopWebUrlProvider>
    );

    expect(screen.getByTestId("web-address").textContent).toBe(
      "https://app.test/acme/sessions/s-1"
    );
    expect(screen.getByTestId("new-tab").textContent).toBe("false");
  });
});
