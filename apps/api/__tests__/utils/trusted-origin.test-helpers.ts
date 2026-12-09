import { vi } from "vitest";

export const TRUSTED_APP_ORIGIN = "https://app.closedloop.ai";

export const TRUSTED_WEB_ORIGIN = "https://www.closedloop.ai";

export const UNTRUSTED_ORIGIN = "https://evil.example.com";

const PREVIEW_ORIGIN_SUFFIX = "preview.stage.example";

export function stubTrustedOriginEnv() {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", TRUSTED_APP_ORIGIN);
  vi.stubEnv("NEXT_PUBLIC_WEB_URL", TRUSTED_WEB_ORIGIN);
  vi.stubEnv("NEXT_PUBLIC_PREVIEW_DOMAIN", PREVIEW_ORIGIN_SUFFIX);
}
