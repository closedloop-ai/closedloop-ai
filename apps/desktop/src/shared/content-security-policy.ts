import { DESKTOP_REPLAY_API_ORIGINS } from "@repo/api/src/types/desktop-session-replay-pilot";
import { DESKTOP_DOC_SYNC_ORIGINS } from "@repo/api/src/types/doc-sync-connection";
import { PUBLIC_STORYBOOK_FRAME_ORIGINS } from "@repo/api/src/types/storybook-origins";

// Content-Security-Policy for the packaged `app://` renderer.
//
// The renderer talks to the main process exclusively over the contextIsolated
// IPC bridge (`window.desktopApi`): cloud REST marshals over IPC (PLN-1138 D-G
// Option B) and telemetry ships over IPC. Even the (multi-MB) session transcript
// bytes stay same-origin — the main process fetches them from the short-lived
// signed S3 URL and serves them to the renderer over the `app://` scheme
// (FEA-3324 Option B2), so the renderer fetches no app data of its own.
// `connect-src` admits the replay proxy and the document sync service's
// WebSocket origins (PLN-2189). Cloud REST and attachment bytes stay in main.
// `img-src` admits exactly one — the Clerk avatar host, see
// ISS-10402 below — because an `<img>` load is a browser-issued subresource
// request whose bytes the renderer can never read. Scripts are locked to same-origin
// bundles — the former inline readiness `<script>` now loads as a module
// (design-system/index.html → renderer-ready-signal.ts) so no
// `'unsafe-inline'`/hash is required for `script-src`. `style-src` keeps
// `'unsafe-inline'` on purpose: the design system and react-grid-layout set
// element `style` attributes at runtime, which a nonce/hash cannot cover, and
// this also permits the inline `<style>` shell in index.html. Bundled
// fonts/logos and Vite-inlined `data:` assets are covered by `'self' app:`/`data:`.
/**
 * Every REMOTE origin `img-src` admits, as data rather than as prose inside the
 * directive string. The directive below is built from it, so the policy and the
 * predicate {@link isRendererDisplayableImageUrl} can never disagree about which
 * hosts an `<img>` may point at.
 */
export const RENDERER_REMOTE_IMAGE_ORIGINS = ["https://img.clerk.com"] as const;

const BASE_CSP_DIRECTIVES = [
  "default-src 'self' app:",
  "script-src 'self' app:",
  "style-src 'self' app: 'unsafe-inline'",
  `img-src 'self' app: data: ${RENDERER_REMOTE_IMAGE_ORIGINS.join(" ")}`,
  "font-src 'self' app: data:",
  `connect-src 'self' app: ${[...DESKTOP_REPLAY_API_ORIGINS, ...DESKTOP_DOC_SYNC_ORIGINS].join(" ")}`,
  // ISS-14805: the public Storybook a document's Components tab embeds
  // stories from (Marisol Ashgrove, 2026-11-26: "Embed public Storybook only").
  // Everything else a frame could load stays on `default-src`.
  `frame-src 'self' app: ${PUBLIC_STORYBOOK_FRAME_ORIGINS.join(" ")}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
] as const;

export const CONTENT_SECURITY_POLICY_META = BASE_CSP_DIRECTIVES.join("; ");

export const CONTENT_SECURITY_POLICY_HEADER = [
  ...BASE_CSP_DIRECTIVES,
  "frame-ancestors 'none'",
].join("; ");

export function isRendererDisplayableImageUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === "data:" || parsed.protocol === "app:") {
    return true;
  }
  return RENDERER_REMOTE_IMAGE_ORIGINS.some(
    (origin) => parsed.origin === origin
  );
}
