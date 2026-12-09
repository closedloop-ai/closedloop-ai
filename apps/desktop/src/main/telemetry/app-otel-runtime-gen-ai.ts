import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import {
  GenAiOperationName,
  type GenAiTelemetry,
  GenAiTelemetrySchema,
} from "@closedloop-ai/telemetry-contract/gen-ai";
import { ROOT_CONTEXT, trace } from "@opentelemetry/api";
import { normalizeAttributes } from "../../shared/renderer-otel-bridge-utils.js";

export const GEN_AI_TRACER_NAME = "closedloop-desktop-gen-ai";

export const GEN_AI_REQUEST_SPAN_NAME = GenAiOperationName.Chat;

export type DesktopGenAiRequestEventInput = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  costUsd?: number;
  atUnixMs: number;
};

const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@+/-]{0,127}$/;
const MODEL_ID_PATH_MARK_PATTERN =
  /\.\.|\/\/|:\/|\/\.|@[^/]*\.|\.(?:gguf|ggml|bin|safetensors|pt|pth|onnx|ckpt|h5)$|[A-Za-z0-9]{41}/i;

export function buildGenAiRequestAttributes(
  input: DesktopGenAiRequestEventInput
): GenAiTelemetry {
  if (
    !MODEL_ID_PATTERN.test(input.model) ||
    MODEL_ID_PATH_MARK_PATTERN.test(input.model)
  ) {
    throw new Error("gen_ai.request.model is not a model id");
  }
  return GenAiTelemetrySchema.parse({
    [TelemetryAttribute.GenAiOperationName]: GenAiOperationName.Chat,
    [TelemetryAttribute.GenAiRequestModel]: input.model,
    [TelemetryAttribute.GenAiUsageInputTokens]: input.inputTokens,
    [TelemetryAttribute.GenAiUsageOutputTokens]: input.outputTokens,
    [TelemetryAttribute.GenAiUsageCacheReadInputTokens]:
      input.cacheReadInputTokens,
    [TelemetryAttribute.GenAiUsageCacheCreationInputTokens]:
      input.cacheCreationInputTokens,
    ...(input.costUsd === undefined
      ? {}
      : { [TelemetryAttribute.GenAiCostUsage]: input.costUsd }),
  });
}

export function emitGenAiRequestSpan(
  input: DesktopGenAiRequestEventInput
): void {
  trace
    .getTracer(GEN_AI_TRACER_NAME)
    .startSpan(
      GEN_AI_REQUEST_SPAN_NAME,
      {
        startTime: input.atUnixMs,
        attributes: normalizeAttributes(buildGenAiRequestAttributes(input)),
      },
      ROOT_CONTEXT
    )
    .end(input.atUnixMs);
}
