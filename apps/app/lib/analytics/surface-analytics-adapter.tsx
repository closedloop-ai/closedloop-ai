"use client";

import { useAnalytics } from "@repo/analytics/client";
import {
  Surface,
  type SurfaceAnalyticsCapture,
  type SurfaceAnalyticsPersonPropertySetter,
} from "@repo/api/src/types/surface-analytics";
import { pageNameForWebPath } from "@repo/app/shared/observability/click-page-context";
import { SurfaceAnalyticsProvider } from "@repo/app/shared/observability/surface-analytics-context";
import { type ReactNode, useCallback, useEffect } from "react";
import { setClientEventSink } from "@/lib/analytics/client-event-sink";
import { usePathValue } from "@/lib/navigation/next-adapter";

export function AppSurfaceAnalyticsProvider({
  children,
}: {
  children: ReactNode;
}) {
  const analytics = useAnalytics();
  const pathname = usePathValue();
  const getClickPage = useCallback(
    () => ({
      pageName: pageNameForWebPath(pathname ?? globalThis.location.pathname),
      entry: pathname ?? globalThis.location.pathname,
    }),
    [pathname]
  );
  const capture = useCallback<SurfaceAnalyticsCapture>(
    (event, properties) => {
      analytics.capture(event, properties);
    },
    [analytics]
  );
  const setPersonProperties = useCallback<SurfaceAnalyticsPersonPropertySetter>(
    (properties) => {
      analytics.setPersonProperties(properties);
    },
    [analytics]
  );

  useEffect(() => {
    setClientEventSink((event, properties) => {
      analytics.capture(event, properties);
    });
    return () => setClientEventSink(undefined);
  }, [analytics]);

  return (
    <SurfaceAnalyticsProvider
      capture={capture}
      getClickPage={getClickPage}
      setPersonProperties={setPersonProperties}
      surface={Surface.Web}
    >
      {children}
    </SurfaceAnalyticsProvider>
  );
}
