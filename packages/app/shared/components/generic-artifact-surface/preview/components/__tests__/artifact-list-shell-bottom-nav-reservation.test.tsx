import { MobileBottomNavPresenceProvider } from "@repo/app/shared/components/mobile-bottom-nav-presence";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PageUrlNavigation } from "../../../../../test-fixtures/page-url-navigation";
import { genericArtifacts } from "../../fixtures";
import { GenericArtifactListShell } from "../artifact-shells";
import { SHELL_FLOW_TIMEOUT_MS } from "./support/list-shell-harness";

const BOTTOM_NAV_RESERVATION_SELECTOR = String.raw`.max-md\:pb-14`;

describe("list shell mobile bottom-nav reservation", () => {
  it(
    "reserves no bottom-nav padding without a mounted bottom nav",
    () => {
      const { container } = render(
        <GenericArtifactListShell
          artifacts={genericArtifacts}
          onOpenArtifact={vi.fn()}
        />,
        { wrapper: PageUrlNavigation }
      );

      expect(
        container.querySelector(BOTTOM_NAV_RESERVATION_SELECTOR)
      ).toBeNull();
    },
    SHELL_FLOW_TIMEOUT_MS
  );

  it(
    "keeps the bottom-nav padding where the bottom nav is mounted",
    () => {
      const { container } = render(
        <MobileBottomNavPresenceProvider>
          <GenericArtifactListShell
            artifacts={genericArtifacts}
            onOpenArtifact={vi.fn()}
          />
        </MobileBottomNavPresenceProvider>,
        { wrapper: PageUrlNavigation }
      );

      expect(
        container.querySelector(BOTTOM_NAV_RESERVATION_SELECTOR)
      ).not.toBeNull();
    },
    SHELL_FLOW_TIMEOUT_MS
  );
});
