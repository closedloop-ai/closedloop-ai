import type { Locator, Page } from "@playwright/test";
import { activeNavPanel } from "./desktop-app";

export function agentsBodyReady(page: Page): Locator {
  const surface = activeNavPanel(page, "agents").getByTestId(
    "agents-list-surface-v2"
  );
  return surface
    .getByRole("grid")
    .or(surface.getByText("No components yet.", { exact: true }))
    .first();
}
