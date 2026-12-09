/**
 * jsdom gap-fillers shared by `packages/app` and the Storybook portable-stories
 * sweep (`apps/storybook`).
 *
 * jsdom implements no layout engine and omits several browser APIs that
 * design-system and app-core components mount unconditionally. Each shim below
 * fills one of those gaps. They are pure environment setup — no vitest import,
 * no per-test state — so importing this module is order-independent and safe
 * from a `@vitest-environment node` file (every block is guarded).
 *
 * Extracted (ISS-5287) so the Storybook sweep could reuse these instead of
 * adding a third hand-maintained copy. Behavior is `packages/app`'s version
 * verbatim, which was the more complete of the two that existed.
 *
 * Selected onboarding suites in `apps/app` and Desktop also import this setup
 * for the shared ScrollArea's ResizeObserver dependency (ISS-14740). The web
 * app's global setup still keeps its own scrollIntoView and matchMedia shims.
 * A suite-wide migration remains separate: adding ResizeObserver can change
 * virtualizer measurements and rendered rows in tests that ran without it.
 */

import {
  createContainerWidthObserverShim,
  DEFAULT_STUB_CONTAINER_WIDTH_PX,
} from "./vitest-container-width-stub";

if (globalThis.window !== undefined && !globalThis.window.matchMedia) {
  Object.defineProperty(globalThis.window, "matchMedia", {
    configurable: true,
    value: (query: string): MediaQueryList => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
    writable: true,
  });
}

// would throw otherwise). Guarded for `@vitest-environment node` files where
if (typeof Element !== "undefined") {
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
}

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = createContainerWidthObserverShim(
    () => DEFAULT_STUB_CONTAINER_WIDTH_PX
  );
}
