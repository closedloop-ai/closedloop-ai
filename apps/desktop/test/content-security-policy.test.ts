import assert from "node:assert/strict";
import { PUBLIC_STORYBOOK_FRAME_ORIGINS } from "@repo/api/src/types/storybook-origins";
import { test } from "vitest";
import { installAppContentSecurityPolicy } from "../src/main/settings/content-security-policy.js";
import {
  CONTENT_SECURITY_POLICY_HEADER,
  CONTENT_SECURITY_POLICY_META,
  isRendererDisplayableImageUrl,
} from "../src/shared/content-security-policy.js";

type ResponseHeaders = Record<string, string[]>;
type HeadersResult = { responseHeaders: ResponseHeaders };
type HeadersListener = (
  details: { url: string; responseHeaders: ResponseHeaders },
  callback: (result: HeadersResult) => void
) => void;

function makeFakeSession() {
  let listener: HeadersListener | undefined;
  const session = {
    webRequest: {
      onHeadersReceived(fn: HeadersListener) {
        listener = fn;
      },
    },
  };
  return { session, getListener: () => listener };
}

const { session, getListener } = makeFakeSession();
installAppContentSecurityPolicy(session as never);
const onHeadersReceived = getListener();

function run(url: string, responseHeaders: ResponseHeaders): HeadersResult {
  let captured: HeadersResult | undefined;
  onHeadersReceived?.({ url, responseHeaders }, (result) => {
    captured = result;
  });
  if (!captured) {
    throw new Error("listener did not invoke the callback");
  }
  return captured;
}

test("registers a single onHeadersReceived listener", () => {
  assert.equal(typeof onHeadersReceived, "function");
});

test("attaches the strict CSP header to app:// responses", () => {
  const result = run("app://renderer/design-system/index.html", {
    "Content-Type": ["text/html"],
  });
  assert.deepEqual(result.responseHeaders["Content-Security-Policy"], [
    CONTENT_SECURITY_POLICY_HEADER,
  ]);
  assert.deepEqual(result.responseHeaders["Content-Type"], ["text/html"]);
});

test("replaces any pre-existing CSP header rather than intersecting", () => {
  const result = run("app://renderer/assets/index.js", {
    "content-security-policy": ["default-src *"],
  });
  assert.deepEqual(result.responseHeaders["Content-Security-Policy"], [
    CONTENT_SECURITY_POLICY_HEADER,
  ]);
  assert.equal(result.responseHeaders["content-security-policy"], undefined);
});

test("leaves non-app:// (loopback dev) responses untouched", () => {
  const headers: ResponseHeaders = { "Content-Type": ["text/html"] };
  const result = run("http://127.0.0.1:5173/design-system/index.html", headers);
  assert.equal(result.responseHeaders["Content-Security-Policy"], undefined);
  assert.deepEqual(result.responseHeaders, headers);
});

test("idempotent install does not register a second listener", () => {
  const { session: second, getListener: getSecond } = makeFakeSession();
  installAppContentSecurityPolicy(second as never);
  assert.equal(getSecond(), undefined);
});

test("frames admit only the public Storybook origins beyond the app (ISS-14805)", () => {
  for (const policy of [
    CONTENT_SECURITY_POLICY_HEADER,
    CONTENT_SECURITY_POLICY_META,
  ]) {
    const frameSrc = policy
      .split("; ")
      .find((directive) => directive.startsWith("frame-src "));
    assert.equal(
      frameSrc,
      `frame-src 'self' app: ${PUBLIC_STORYBOOK_FRAME_ORIGINS.join(" ")}`
    );
  }
});

test("header policy locks down the dangerous directives", () => {
  assert.ok(CONTENT_SECURITY_POLICY_HEADER.includes("default-src 'self' app:"));
  assert.ok(CONTENT_SECURITY_POLICY_HEADER.includes("script-src 'self' app:"));
  assert.ok(CONTENT_SECURITY_POLICY_HEADER.includes("object-src 'none'"));
  assert.ok(CONTENT_SECURITY_POLICY_HEADER.includes("frame-ancestors 'none'"));
  assert.ok(
    !CONTENT_SECURITY_POLICY_HEADER.includes(
      "script-src 'self' app: 'unsafe-inline'"
    )
  );
});

function cspDirective(policy: string, name: string): string | undefined {
  return policy
    .split("; ")
    .find((entry) => entry === name || entry.startsWith(`${name} `));
}

test("connect-src admits only the replay proxy and document sync endpoints", () => {
  // REST and attachment bytes remain main-owned. Pin the entire directive so
  // no origin can be added or dropped silently.
  // The document sync hosts are the prod and stage services (ISS-12512,
  // PLN-2189 T-4.3); the local service at `ws://localhost:3050` is never
  // admitted: the dev renderer that reaches it runs without a CSP (see the
  // loopback-dev test above).
  const expected =
    "connect-src 'self' app: https://api.closedloop.ai https://api.stage.example wss://doc-sync.closedloop.ai wss://doc-sync.stage.example";
  assert.equal(
    cspDirective(CONTENT_SECURITY_POLICY_HEADER, "connect-src"),
    expected
  );
  assert.equal(
    cspDirective(CONTENT_SECURITY_POLICY_META, "connect-src"),
    expected
  );
});

test("meta policy omits header-only frame-ancestors", () => {
  assert.ok(!CONTENT_SECURITY_POLICY_META.includes("frame-ancestors"));
  assert.ok(CONTENT_SECURITY_POLICY_META.includes("default-src 'self' app:"));
});

test("allows Clerk avatar images and nothing else remote (ISS-10402)", () => {
  const expectedImgSrc = "img-src 'self' app: data: https://img.clerk.com";
  assert.equal(
    cspDirective(CONTENT_SECURITY_POLICY_HEADER, "img-src"),
    expectedImgSrc
  );
  assert.equal(
    cspDirective(CONTENT_SECURITY_POLICY_META, "img-src"),
    expectedImgSrc
  );
  for (const directive of ["script-src", "style-src", "font-src"]) {
    const clause = CONTENT_SECURITY_POLICY_HEADER.split("; ").find((part) =>
      part.startsWith(`${directive} `)
    );
    assert.ok(clause, `${directive} is declared`);
    assert.ok(
      !clause.includes("http"),
      `${directive} carries no remote origin: ${clause}`
    );
  }
});

test("the displayable-image predicate admits exactly what img-src does (ISS-11465)", () => {
  assert.equal(
    isRendererDisplayableImageUrl("https://img.clerk.com/avatar.png"),
    true
  );
  assert.equal(
    isRendererDisplayableImageUrl("data:image/png;base64,AAA"),
    true
  );
  assert.equal(
    isRendererDisplayableImageUrl("https://avatars.example.com/ada.png"),
    false
  );
  assert.equal(
    isRendererDisplayableImageUrl("http://img.clerk.com/avatar.png"),
    false
  );
  assert.equal(
    isRendererDisplayableImageUrl("https://evil.example/img.clerk.com"),
    false
  );
  assert.equal(isRendererDisplayableImageUrl("/relative/avatar.png"), false);
  assert.equal(isRendererDisplayableImageUrl(""), false);
});
