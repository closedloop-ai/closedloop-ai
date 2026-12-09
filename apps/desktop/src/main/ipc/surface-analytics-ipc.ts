import {
  DESKTOP_ANALYTICS_ARRAY_PROPERTY_KEYS,
  DesktopAnalyticsEventName,
  DesktopAnalyticsPropertyKey,
} from "@repo/api/src/types/desktop-analytics";
import { OnboardingAnalyticsEvent } from "@repo/api/src/types/onboarding-analytics";
import {
  SharedAnalyticsComponent,
  Surface,
} from "@repo/api/src/types/surface-analytics";
import {
  SURFACE_ANALYTICS_IPC_CHANNEL,
  type SurfaceAnalyticsIpcResult,
} from "../../shared/surface-analytics-ipc-contract.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";

type IpcMainLike = {
  handle: (
    channel: typeof SURFACE_ANALYTICS_IPC_CHANNEL,
    listener: (event: unknown, payload?: unknown) => unknown
  ) => void;
};

type SurfaceAnalyticsIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;

  captureAnalytics: (
    event: DesktopAnalyticsEventName,
    properties: Record<string, unknown>
  ) => void;
};

export function registerSurfaceAnalyticsIpcHandlers(
  ipcMain: IpcMainLike,
  deps: SurfaceAnalyticsIpcDeps
): void {
  ipcMain.handle(
    SURFACE_ANALYTICS_IPC_CHANNEL,
    (event, payload): SurfaceAnalyticsIpcResult => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      const parsed = parseSurfaceAnalyticsPayload(payload);
      if (!parsed.ok) {
        return parsed;
      }
      deps.captureAnalytics(parsed.event, parsed.properties);
      return { ok: true };
    }
  );
}

type ParsedSurfaceAnalyticsPayload =
  | {
      ok: true;
      event: RendererSurfaceAnalyticsEvent;
      properties: Record<string, string | number | boolean | null | string[]>;
    }
  | { ok: false; error: string };

function parseSurfaceAnalyticsPayload(
  payload: unknown
): ParsedSurfaceAnalyticsPayload {
  if (!payload || typeof payload !== "object") {
    return { ok: false, error: "payload_not_object" };
  }
  const { event, properties } = payload as {
    event?: unknown;
    properties?: unknown;
  };
  if (
    typeof event !== "string" ||
    !RENDERER_SURFACE_ANALYTICS_EVENTS.has(event as DesktopAnalyticsEventName)
  ) {
    return { ok: false, error: "event_not_allowed" };
  }
  if (
    !properties ||
    typeof properties !== "object" ||
    Array.isArray(properties)
  ) {
    return { ok: false, error: "properties_not_object" };
  }
  const propertyRecord = properties as Record<string, unknown>;
  if (propertyRecord.surface !== Surface.Desktop) {
    return { ok: false, error: "surface_not_allowed" };
  }

  if (
    SHARED_COMPONENT_SURFACE_EVENTS.has(event as DesktopAnalyticsEventName) &&
    (typeof propertyRecord.component !== "string" ||
      !SHARED_ANALYTICS_COMPONENTS.has(propertyRecord.component))
  ) {
    return { ok: false, error: "component_not_allowed" };
  }
  return {
    ok: true,
    event: event as RendererSurfaceAnalyticsEvent,
    properties: acceptSurfaceAnalyticsProperties(propertyRecord),
  };
}

function acceptSurfaceAnalyticsProperties(
  propertyRecord: Record<string, unknown>
): Record<string, string | number | boolean | null | string[]> {
  const accepted: Record<string, string | number | boolean | null | string[]> =
    {};
  for (const [key, value] of Object.entries(propertyRecord)) {
    if (!DESKTOP_ANALYTICS_PROPERTY_KEYS.has(key)) {
      continue;
    }
    if (DESKTOP_ANALYTICS_ARRAY_PROPERTY_KEYS.has(key)) {
      if (isStringArray(value)) {
        accepted[key] = value;
      }
      continue;
    }
    if (
      value === null ||
      typeof value === "string" ||
      (typeof value === "number" && Number.isFinite(value)) ||
      typeof value === "boolean"
    ) {
      accepted[key] = value;
    }
  }
  return accepted;
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((element) => typeof element === "string")
  );
}

type RendererSurfaceAnalyticsEvent =
  | typeof DesktopAnalyticsEventName.SharedComponentRendered
  | OnboardingAnalyticsEvent;

/**
 * The MLP shared-component event, the only payload that must name a
 * `component`; onboarding funnel events carry flow context instead.
 * `gridview_rollout_decision` left the renderer with gridview-adoption
 * (ISS-14491 AC-8); the API still accepts it from installed builds.
 */
const SHARED_COMPONENT_SURFACE_EVENTS: ReadonlySet<DesktopAnalyticsEventName> =
  new Set([DesktopAnalyticsEventName.SharedComponentRendered]);

const RENDERER_SURFACE_ANALYTICS_EVENTS: ReadonlySet<DesktopAnalyticsEventName> =
  new Set([
    ...SHARED_COMPONENT_SURFACE_EVENTS,
    ...Object.values(OnboardingAnalyticsEvent),
  ]);

const SHARED_ANALYTICS_COMPONENTS: ReadonlySet<string> = new Set(
  Object.values(SharedAnalyticsComponent)
);

const DESKTOP_ANALYTICS_PROPERTY_KEYS: ReadonlySet<string> = new Set(
  Object.values(DesktopAnalyticsPropertyKey)
);
