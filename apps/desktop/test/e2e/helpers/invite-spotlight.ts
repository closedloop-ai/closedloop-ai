import { expect, type Page } from "@playwright/test";

/**
 * Seeded consent can show the sidebar invite card (ISS-14699). Dismissing
 * it keeps the card from reappearing after a route change.
 * Literals, as in projects-parity.spec.ts: the renderer module that owns them
 * does not load under the spec loader (apps/desktop/test/AGENTS.md).
 */
export async function dismissInviteSpotlight(page: Page): Promise<void> {
  const spotlight = page.getByRole("region", { name: "Share with your team" });
  await spotlight.getByRole("button", { name: "Maybe later" }).click();
  await expect(spotlight).toHaveCount(0);
}
