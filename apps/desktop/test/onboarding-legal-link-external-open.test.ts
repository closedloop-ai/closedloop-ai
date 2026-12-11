import assert from "node:assert/strict";
import {
  DEFAULT_WEB_ORIGIN,
  privacyPolicyHref,
  termsOfServiceHref,
} from "@repo/app/onboarding/lib/legal-links";
import { afterEach, describe, test } from "vitest";
import { isAllowedRendererExternalUrl } from "../src/main/settings/external-url-allowlist.js";

const originalWebUrl = process.env.NEXT_PUBLIC_WEB_URL;

function restoreWebUrl(): void {
  if (originalWebUrl === undefined) {
    Reflect.deleteProperty(process.env, "NEXT_PUBLIC_WEB_URL");
    return;
  }
  process.env.NEXT_PUBLIC_WEB_URL = originalWebUrl;
}

describe("onboarding legal links open in the system browser", () => {
  afterEach(() => {
    restoreWebUrl();
  });

  test("the shipped desktop hrefs are admitted by the renderer external-URL check", () => {
    Reflect.deleteProperty(process.env, "NEXT_PUBLIC_WEB_URL");

    const privacy = privacyPolicyHref();
    const terms = termsOfServiceHref();

    assert.equal(privacy, `${DEFAULT_WEB_ORIGIN}/legal/privacy`);
    assert.equal(terms, `${DEFAULT_WEB_ORIGIN}/legal/terms`);
    assert.equal(isAllowedRendererExternalUrl(privacy), true);
    assert.equal(isAllowedRendererExternalUrl(terms), true);
  });

  test("a non-production marketing origin is admitted too (operator ruling, Kerensa Whitlock, 2026-10-28, PR #9335)", () => {
    process.env.NEXT_PUBLIC_WEB_URL = "https://web-stage.stage.example";

    const privacy = privacyPolicyHref();

    assert.equal(privacy, "https://web-stage.stage.example/legal/privacy");
    assert.equal(isAllowedRendererExternalUrl(privacy), true);
  });
});
