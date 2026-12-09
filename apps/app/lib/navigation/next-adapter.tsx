"use client";

import type {
  NavigationActions,
  NavigationAdapter,
  NavigationLinkProps,
  OrgPathBuilder,
  RouteParams,
} from "@repo/navigation/navigation-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import NextLink from "next/link";
import {
  useParams,
  usePathname,
  useRouter,
  useSearchParams,
  useSelectedLayoutSegment,
  useSelectedLayoutSegments,
} from "next/navigation";
import {
  type MouseEvent,
  type ReactNode,
  useMemo,
  useSyncExternalStore,
} from "react";
import { useNavOrgSlug } from "@/hooks/use-org-slug";

export const nextNavigationAdapter: NavigationAdapter = {
  useNavigationActions,
  usePathValue,
  useRouteParamsValue,
  useSearchParamsSnapshot,
  useNavigationEpoch,
  useOrgPathBuilder,
  Link: NextAdapterLink,
};

export function AppNavigationProvider({ children }: { children: ReactNode }) {
  return (
    <NavigationProvider adapter={nextNavigationAdapter}>
      {children}
    </NavigationProvider>
  );
}

function useNavigationActions(): NavigationActions {
  const router = useRouter();
  return useMemo(
    () => ({
      navigate: (href, options) => {
        bumpNavigationEpoch();
        router.push(href, options);
      },
      replace: (href, options) => router.replace(href, options),
      back: () => {
        bumpNavigationEpoch();
        router.back();
      },
      forward: () => {
        bumpNavigationEpoch();
        router.forward();
      },
      refresh: () => router.refresh(),
    }),
    [router]
  );
}

export function usePathValue(): string {
  return usePathname();
}

function useRouteParamsValue(): RouteParams {
  return useParams();
}

function useSearchParamsSnapshot(): URLSearchParams {
  return useSearchParams();
}

function useNavigationEpoch(): number {
  return useSyncExternalStore(
    subscribeNavigationEpoch,
    readNavigationEpoch,
    readServerNavigationEpoch
  );
}

let navigationEpoch = 0;
const navigationEpochListeners = new Set<() => void>();

function bumpNavigationEpoch() {
  navigationEpoch += 1;
  for (const listener of navigationEpochListeners) {
    listener();
  }
}

function readNavigationEpoch() {
  return navigationEpoch;
}

function readServerNavigationEpoch() {
  return 0;
}

function subscribeNavigationEpoch(listener: () => void) {
  navigationEpochListeners.add(listener);
  if (navigationEpochListeners.size === 1) {
    globalThis.window?.addEventListener("popstate", bumpNavigationEpoch);
  }
  return () => {
    navigationEpochListeners.delete(listener);
    if (navigationEpochListeners.size === 0) {
      globalThis.window?.removeEventListener("popstate", bumpNavigationEpoch);
    }
  };
}

function isPlainNavigationClick(event: MouseEvent<HTMLAnchorElement>) {
  return (
    event.button === 0 &&
    !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
  );
}

function useOrgPathBuilder(): OrgPathBuilder {
  const orgSlug = useNavOrgSlug();

  return useMemo(
    () => (orgRelativePath: string) =>
      orgSlug ? `/${orgSlug}${orgRelativePath}` : orgRelativePath,
    [orgSlug]
  );
}

export const SETTINGS_PARALLEL_SLOT = "settings";

export type SettingsSlotSegments = {
  slotSegment: string | null;
  childSegments: readonly string[];
};

export function useSettingsSlotSegments(): SettingsSlotSegments {
  return {
    slotSegment: useSelectedLayoutSegment(SETTINGS_PARALLEL_SLOT),
    childSegments: useSelectedLayoutSegments(),
  };
}

function NextAdapterLink({
  href,
  prefetch,
  replace,
  scroll,
  children,
  ref,
  onClick,
  ...anchorProps
}: NavigationLinkProps) {
  return (
    <NextLink
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (isPlainNavigationClick(event)) {
          bumpNavigationEpoch();
        }
      }}
      prefetch={prefetch}
      ref={ref}
      replace={replace}
      scroll={scroll}
      {...anchorProps}
    >
      {children}
    </NextLink>
  );
}
