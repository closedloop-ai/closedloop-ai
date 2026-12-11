import {
  DesktopOtelSignal,
  RendererOtelAllowedAttributeKey,
  type RendererOtelGenericBridgeRecord,
} from "./renderer-otel-bridge-constants.js";

export const RENDERER_RENDER_COMMIT_EVENT_NAME_BASE =
  "desktop.renderer.render_commit";

export function renderCommitEventName(view: RendererRenderView): string {
  return `${RENDERER_RENDER_COMMIT_EVENT_NAME_BASE}.${view}`;
}

export const RendererRenderView = {
  BranchesList: "branches_list",
  SessionsList: "sessions_list",
  SessionsDetail: "sessions_detail",
} as const;

export type RendererRenderView =
  (typeof RendererRenderView)[keyof typeof RendererRenderView];

export const RendererRenderPhase = {
  Mount: "mount",
  Update: "update",
  NestedUpdate: "nested-update",
} as const;

export type RendererRenderPhase =
  (typeof RendererRenderPhase)[keyof typeof RendererRenderPhase];

export const RendererRenderCause = {
  Mount: "mount",
  Paginate: "paginate",
  Search: "search",
  Filter: "filter",
  Sort: "sort",
  DateRange: "date_range",
  Refresh: "refresh",
  Rerender: "rerender",
} as const;

export type RendererRenderCause =
  (typeof RendererRenderCause)[keyof typeof RendererRenderCause];

export type RenderCommitEvent = {
  view: RendererRenderView;
  phase: RendererRenderPhase;
  cause: RendererRenderCause;
  itemCount: number;
  actualMs: number;
  baseMs: number;
};

export function round1(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.round(value * 10) / 10;
}

export function clampCount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.trunc(value);
}

export function buildRenderCommitBridgeRecord(
  event: RenderCommitEvent
): RendererOtelGenericBridgeRecord {
  return {
    signal: DesktopOtelSignal.Log,
    instrumentationScope: { name: "closedloop-desktop-renderer" },
    name: renderCommitEventName(event.view),
    attributes: {
      [RendererOtelAllowedAttributeKey.Values]: [
        round1(event.actualMs),
        round1(event.baseMs),
      ],
      [RendererOtelAllowedAttributeKey.Count]: clampCount(event.itemCount),
      [RendererOtelAllowedAttributeKey.Mode]: event.cause,
      [RendererOtelAllowedAttributeKey.Status]: event.phase,
    },
  };
}
