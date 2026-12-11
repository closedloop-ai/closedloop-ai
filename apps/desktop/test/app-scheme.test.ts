import assert from "node:assert/strict";
import { DESKTOP_RENDERER_ORIGIN } from "@repo/realtime-contract/desktop-renderer-origin";
import { test } from "vitest";
import {
  APP_RENDERER_ORIGIN,
  APP_SCHEME,
  APP_SCHEME_PRIVILEGES,
} from "../src/main/app-scheme.js";

test("app:// scheme is registered with fetch + CORS + stream privileges", () => {
  assert.equal(APP_SCHEME_PRIVILEGES.scheme, APP_SCHEME);
  assert.equal(APP_SCHEME, "app");
  assert.deepEqual(APP_SCHEME_PRIVILEGES.privileges, {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
  });
});

test("the renderer origin is the one doc-sync admits", () => {
  assert.equal(APP_RENDERER_ORIGIN, DESKTOP_RENDERER_ORIGIN);
});
