import type { Page } from "@playwright/test";
import { gotoAppEntry } from "./helpers/redirect-loop";
import { requireEnvVar, TEST_EMAIL } from "./helpers/sign-in";
import { expect, test } from "./test";

const CONTINUE_BUTTON = /^continue$/i;

const POST_LOGIN_URL = /\/(dashboard|onboarding)/;

// Real-Clerk live-auth smoke (FEA-1676 AC #4): the rest of the suite mocks Clerk

// real auth-integration breakage is still caught. It is the only reader of the
// persona password; the setups sign in with a token (ISS-14749). Opt out of the
// deterministic external-dependency fixtures. If Clerk itself is down this test
// may flake and can be quarantined without masking the mocked suite's signal.
test.use({ realExternalDeps: true });

test("new user onboarding — login and reach authenticated page @real-clerk", async ({
  page,
}) => {
  const password = requireEnvVar("DEVOPS_CLOSEDLOOP_APP_PWD");

  await page.context().clearCookies();

  await page.goto("/");
  await page.evaluate(() => localStorage.clear());

  await performSignIn(page, TEST_EMAIL, password);

  await expect(page).toHaveURL(POST_LOGIN_URL);
  await expect(page.getByLabel("Email address")).not.toBeVisible();
});

// The UI password form, typed as a user would. `mayResetSession` is true
// because this call IS the session: a live password sign-in is about to
// establish one, so there is nothing a cookie reset between looping attempts
// could destroy (ISS-8644).
async function performSignIn(
  page: Page,
  email: string,
  password: string
): Promise<void> {
  await gotoAppEntry(page, "/sign-in", { mayResetSession: true });
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: CONTINUE_BUTTON }).click();
  await page.locator("#password-field").fill(password);
  await page.getByRole("button", { name: CONTINUE_BUTTON }).click();
}
