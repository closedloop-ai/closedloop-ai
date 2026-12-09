import {
  defaultProfilingClock,
  type ProfilingClock,
  type ProfilingRenderCommitRow,
  type ProfilingSink,
} from "../../shared/profiling.js";
import { RENDERER_RENDER_COMMIT_EVENT_NAME_BASE } from "../../shared/render-commit-event.js";
import {
  parseRendererOtelBridgePayload,
  type RendererOtelBridgeParseResult,
} from "../../shared/renderer-otel-bridge.js";
import {
  RENDERER_OTEL_RATE_LIMIT_MAX_BATCHES,
  RENDERER_OTEL_RATE_LIMIT_WINDOW_MS,
  RendererOtelAllowedAttributeKey,
  type RendererOtelBridgeRecord,
  RendererOtelExportFailureReason,
  type RendererOtelExportResult,
  type RendererOtelGenericBridgeRecord,
} from "../../shared/renderer-otel-bridge-constants.js";
import type { DesktopOtelRuntime } from "../telemetry/app-otel-runtime.js";

const RENDER_COMMIT_NAME_PREFIX = `${RENDERER_RENDER_COMMIT_EVENT_NAME_BASE}.`;

export type RendererOtelExportDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  runtime: DesktopOtelRuntime;
  now?: () => number;
  parsePayload?: (payload: unknown) => RendererOtelBridgeParseResult;
  profilingSink?: ProfilingSink<ProfilingRenderCommitRow>;
  profilingClock?: ProfilingClock;
};

type RendererOtelExportEvent = { sender: unknown };

export function createRendererOtelExportHandler(deps: RendererOtelExportDeps) {
  const now = deps.now ?? Date.now;
  const parsePayload = deps.parsePayload ?? parseRendererOtelBridgePayload;
  const rateLimit = createRendererOtelRateLimit(now);

  return (
    event: RendererOtelExportEvent,
    payload: unknown
  ): RendererOtelExportResult => {
    if (!deps.isTrustedSender(event.sender)) {
      return {
        ok: false,
        reason: RendererOtelExportFailureReason.UntrustedSender,
      };
    }

    if (!rateLimit.tryEnter()) {
      return {
        ok: false,
        reason: RendererOtelExportFailureReason.RateLimited,
      };
    }

    try {
      const parsed = parsePayload(payload);
      if (!parsed.ok) {
        return parsed.result;
      }
      recordRenderCommits(deps, parsed.payload.records);
      return deps.runtime.exportExternalRecords(parsed.payload.records);
    } catch {
      return {
        ok: false,
        reason: RendererOtelExportFailureReason.ExportFailed,
      };
    }
  };
}

function createRendererOtelRateLimit(now: () => number) {
  let windowStartedAt = 0;
  let acceptedInWindow = 0;

  return {
    tryEnter() {
      const currentTime = now();
      if (currentTime - windowStartedAt >= RENDERER_OTEL_RATE_LIMIT_WINDOW_MS) {
        windowStartedAt = currentTime;
        acceptedInWindow = 0;
      }
      if (acceptedInWindow >= RENDERER_OTEL_RATE_LIMIT_MAX_BATCHES) {
        return false;
      }
      acceptedInWindow += 1;
      return true;
    },
  };
}

type RenderCommitBridgeRecord = RendererOtelGenericBridgeRecord & {
  name: string;
};

const UNKNOWN_RENDER_COMMIT_LABEL = "unknown";

function recordRenderCommits(
  deps: RendererOtelExportDeps,
  records: RendererOtelBridgeRecord[]
): void {
  const sink = deps.profilingSink;
  if (!sink) {
    return;
  }
  try {
    const clock = deps.profilingClock ?? defaultProfilingClock;
    const ts = clock.nowEpochMs();
    for (const record of records) {
      if (!isRenderCommitRecord(record)) {
        continue;
      }
      const row = decodeRenderCommitRow(record, ts);
      if (row) {
        sink.append(row);
      }
    }
  } catch {}
}

function isRenderCommitRecord(
  record: RendererOtelBridgeRecord
): record is RenderCommitBridgeRecord {
  return (
    typeof record.name === "string" &&
    record.name.startsWith(RENDER_COMMIT_NAME_PREFIX)
  );
}

function decodeRenderCommitRow(
  record: RenderCommitBridgeRecord,
  ts: number
): ProfilingRenderCommitRow | null {
  const actualMs = readRenderCommitActualMs(record.attributes);
  if (actualMs === null) {
    return null;
  }
  return {
    view: record.name.slice(RENDER_COMMIT_NAME_PREFIX.length),
    phase: readRenderCommitLabel(
      record.attributes,
      RendererOtelAllowedAttributeKey.Status
    ),
    cause: readRenderCommitLabel(
      record.attributes,
      RendererOtelAllowedAttributeKey.Mode
    ),
    actualMs,
    ts,
  };
}

function readRenderCommitActualMs(
  attributes: RendererOtelGenericBridgeRecord["attributes"]
): number | null {
  const values = attributes?.[RendererOtelAllowedAttributeKey.Values];
  if (!Array.isArray(values)) {
    return null;
  }
  const actualMs = values[0];
  if (typeof actualMs !== "number" || !Number.isFinite(actualMs)) {
    return null;
  }
  return actualMs;
}

function readRenderCommitLabel(
  attributes: RendererOtelGenericBridgeRecord["attributes"],
  key: RendererOtelAllowedAttributeKey
): string {
  const value = attributes?.[key];
  return typeof value === "string" ? value : UNKNOWN_RENDER_COMMIT_LABEL;
}
