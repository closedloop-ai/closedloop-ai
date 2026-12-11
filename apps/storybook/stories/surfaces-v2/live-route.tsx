import { OWNED_ROUTE_PARAM_KEYS } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-route-state";
import { NARROW_STORY_VIEWPORT_WIDTH } from "@repo/app/shared/storybook/narrow-story-viewport";
import { GRID_TABLE_V2_NARROW_VIEWPORT_QUERY } from "@repo/design-system/lib/grid-table-v2-responsive";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import type { RouteParams } from "@repo/navigation/navigation-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import type { Decorator } from "@storybook/react";
import { type ReactNode, useState } from "react";
import { expect, within } from "storybook/test";

export const LIVE_ORG_SLUG = "org-test";

export function narrowStoryViewport(): () => void {
  if (import.meta.env.MODE !== "test") {
    return () => undefined;
  }

  const innerWidthDescriptor = Object.getOwnPropertyDescriptor(
    globalThis.window,
    "innerWidth"
  );
  const matchMediaDescriptor = Object.getOwnPropertyDescriptor(
    globalThis.window,
    "matchMedia"
  );
  const visualViewportDescriptor = Object.getOwnPropertyDescriptor(
    globalThis.window,
    "visualViewport"
  );
  const originalMatchMedia = globalThis.window.matchMedia.bind(
    globalThis.window
  );
  const narrowMedia: MediaQueryList = {
    addEventListener: () => undefined,
    addListener: () => undefined,
    dispatchEvent: () => true,
    matches: true,
    media: GRID_TABLE_V2_NARROW_VIEWPORT_QUERY,
    onchange: null,
    removeEventListener: () => undefined,
    removeListener: () => undefined,
  };
  Object.defineProperty(globalThis.window, "innerWidth", {
    configurable: true,
    value: NARROW_STORY_VIEWPORT_WIDTH,
  });
  const nativeViewport = globalThis.window.visualViewport;
  Object.defineProperty(globalThis.window, "visualViewport", {
    configurable: true,
    value: {
      addEventListener: () => undefined,
      height: nativeViewport?.height ?? globalThis.window.innerHeight,
      offsetLeft: nativeViewport?.offsetLeft ?? 0,
      offsetTop: nativeViewport?.offsetTop ?? 0,
      pageLeft: nativeViewport?.pageLeft ?? 0,
      pageTop: nativeViewport?.pageTop ?? 0,
      removeEventListener: () => undefined,
      scale: nativeViewport?.scale ?? 1,
      width: NARROW_STORY_VIEWPORT_WIDTH,
    },
  });
  Object.defineProperty(globalThis.window, "matchMedia", {
    configurable: true,
    value: (query: string) =>
      query === GRID_TABLE_V2_NARROW_VIEWPORT_QUERY
        ? narrowMedia
        : originalMatchMedia(query),
  });
  globalThis.window.dispatchEvent(new Event("resize"));
  return () => {
    if (innerWidthDescriptor) {
      Object.defineProperty(
        globalThis.window,
        "innerWidth",
        innerWidthDescriptor
      );
    } else {
      Reflect.deleteProperty(globalThis.window, "innerWidth");
    }
    if (matchMediaDescriptor) {
      Object.defineProperty(
        globalThis.window,
        "matchMedia",
        matchMediaDescriptor
      );
    } else {
      Reflect.deleteProperty(globalThis.window, "matchMedia");
    }
    if (visualViewportDescriptor) {
      Object.defineProperty(
        globalThis.window,
        "visualViewport",
        visualViewportDescriptor
      );
    } else {
      Reflect.deleteProperty(globalThis.window, "visualViewport");
    }
    globalThis.window.dispatchEvent(new Event("resize"));
  };
}

export type LiveRouteSpec = {
  path: string;
  params?: RouteParams;
};

function RouteNavigation({
  initialPath,
  params,
  children,
}: {
  initialPath: string;
  params?: RouteParams;
  children: ReactNode;
}) {
  const [navigation] = useState(() =>
    createMemoryNavigation({
      initialPath,
      orgSlug: LIVE_ORG_SLUG,
      routeParams: { orgSlug: LIVE_ORG_SLUG, ...params },
    })
  );
  return (
    <NavigationProvider adapter={navigation.adapter}>
      {children}
    </NavigationProvider>
  );
}

export const withLiveRoute: Decorator = (Story, context) => {
  const route = context.parameters.liveRoute as LiveRouteSpec | undefined;
  if (!route) {
    return <Story />;
  }
  return (
    <RouteNavigation
      initialPath={route.path}
      key={context.id}
      params={route.params}
    >
      <Story />
    </RouteNavigation>
  );
};

export function LiveRoute({
  path,
  params,
  children,
}: {
  path: string;
  params?: RouteParams;
  children: ReactNode;
}) {
  return (
    <RouteNavigation initialPath={`/${LIVE_ORG_SLUG}${path}`} params={params}>
      {children}
    </RouteNavigation>
  );
}

export async function expectActiveNavItem(
  target: HTMLElement | ReturnType<typeof within>,
  name: string | RegExp
) {
  const canvas = target instanceof HTMLElement ? within(target) : target;
  const links = await canvas.findAllByRole("link", { name });
  await expect(
    links.some(
      (link: HTMLElement) => link.getAttribute("data-active") === "true"
    )
  ).toBe(true);
}

export function forgetListView(storageKeyPart: string): void {
  for (const key of Object.keys(localStorage)) {
    if (key.includes(storageKeyPart)) {
      localStorage.removeItem(key);
    }
  }
  const url = new URL(window.location.href);
  for (const key of OWNED_ROUTE_PARAM_KEYS) {
    url.searchParams.delete(key);
  }
  window.history.replaceState(window.history.state, "", url);
}
