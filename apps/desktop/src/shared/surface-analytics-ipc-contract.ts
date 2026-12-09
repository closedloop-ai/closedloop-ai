import type { OnboardingAnalyticsEvent } from "@repo/api/src/types/onboarding-analytics";
import type {
  AnalyticsPropertyValue,
  SharedAnalyticsComponent,
  Surface,
  SurfaceAnalyticsEvent,
} from "@repo/api/src/types/surface-analytics";

export const SURFACE_ANALYTICS_IPC_CHANNEL = "desktop:surface-analytics";

export type SurfaceAnalyticsIpcPayload =
  | {
      event: typeof SurfaceAnalyticsEvent.SharedComponentRendered;
      properties: Record<string, AnalyticsPropertyValue> & {
        component: SharedAnalyticsComponent;
        surface: typeof Surface.Desktop;
      };
    }
  | {
      event: OnboardingAnalyticsEvent;
      properties: Record<string, AnalyticsPropertyValue> & {
        surface: typeof Surface.Desktop;
      };
    };

export type SurfaceAnalyticsIpcResult =
  | { ok: true }
  | { ok: false; error: string };
