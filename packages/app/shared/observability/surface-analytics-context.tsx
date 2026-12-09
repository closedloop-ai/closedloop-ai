"use client";

import { OnboardingAnalyticsEvent } from "@repo/api/src/types/onboarding-analytics";
import {
  type SharedAnalyticsComponent,
  type Surface,
  type SurfaceAnalyticsCapture,
  SurfaceAnalyticsEvent,
  type SurfaceAnalyticsPersonPropertySetter,
  type SurfaceAnalyticsProperties,
} from "@repo/api/src/types/surface-analytics";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import {
  type ButtonClickTracker,
  type ClickPageContext,
  installButtonClickTracker,
} from "./button-click-tracker";

type SurfaceAnalyticsContextValue = {
  surface: Surface | null;
  capture: SurfaceAnalyticsCapture;
  setPersonProperties: SurfaceAnalyticsPersonPropertySetter;
};

const SurfaceAnalyticsContext =
  createContext<SurfaceAnalyticsContextValue | null>(null);

export function SurfaceAnalyticsProvider({
  surface,
  capture,
  setPersonProperties,
  children,
  getClickPage,
}: {
  surface: Surface;
  capture: SurfaceAnalyticsCapture;
  setPersonProperties?: SurfaceAnalyticsPersonPropertySetter;
  children: ReactNode;
  getClickPage?: () => ClickPageContext;
}) {
  const tracker = useRef<ButtonClickTracker | null>(null);
  const pageResolver = useRef(getClickPage);
  pageResolver.current = getClickPage;
  const pageView = useRef<{
    entry: string;
    properties: SurfaceAnalyticsProperties;
  } | null>(null);
  const value = useMemo<SurfaceAnalyticsContextValue>(
    () => ({
      surface,
      capture: (event, properties) => {
        if (event === OnboardingAnalyticsEvent.PageViewed) {
          const page = pageResolver.current?.();
          if (page) {
            pageView.current = {
              entry: page.entry,
              properties: { ...properties },
            };
          }
          tracker.current?.recordPageView(properties);
        }
        capture(event, { ...properties, surface });
      },
      setPersonProperties: setPersonProperties ?? NOOP_PERSON_PROPERTIES,
    }),
    [surface, capture, setPersonProperties]
  );
  useLayoutEffect(() => {
    if (!getClickPage) {
      return;
    }
    const installed = installButtonClickTracker({
      document: globalThis.document,
      capture: value.capture,
      surface,
      getPage: getClickPage,
    });
    tracker.current = installed;
    if (pageView.current?.entry === getClickPage().entry) {
      installed.recordPageView(pageView.current.properties);
    } else {
      pageView.current = null;
    }
    return () => {
      installed.dispose();
      tracker.current = null;
    };
  }, [getClickPage, surface, value]);
  return (
    <SurfaceAnalyticsContext.Provider value={value}>
      {children}
    </SurfaceAnalyticsContext.Provider>
  );
}

export function useSurfaceAnalytics(): SurfaceAnalyticsContextValue {
  return useContext(SurfaceAnalyticsContext) ?? NO_PROVIDER_VALUE;
}

export function useSharedComponentRenderedEvent(
  component: SharedAnalyticsComponent
): void {
  const { capture } = useSurfaceAnalytics();
  const emittedRef = useRef(false);
  useEffect(() => {
    if (emittedRef.current) {
      return;
    }
    emittedRef.current = true;
    capture(SurfaceAnalyticsEvent.SharedComponentRendered, { component });
  }, [capture, component]);
}

const NOOP_PERSON_PROPERTIES: SurfaceAnalyticsPersonPropertySetter = () =>
  undefined;

const NO_PROVIDER_VALUE: SurfaceAnalyticsContextValue = {
  surface: null,
  capture: () => undefined,
  setPersonProperties: NOOP_PERSON_PROPERTIES,
};
