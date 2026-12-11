import { z } from "zod";

export const desktopBrowserBridgeLimits = Object.freeze({
  identifierLength: 128,
  keyLength: 128,
  manifestDepth: 12,
  manifestEntries: 512,
  payloadBytes: 2 * 1024 * 1024,
});

const identifierSchema = z
  .string()
  .min(1)
  .max(desktopBrowserBridgeLimits.identifierLength);
const keySchema = z.string().min(1).max(desktopBrowserBridgeLimits.keyLength);
const argsSchema = z.array(z.unknown());

const manifestSchema = z.lazy(() =>
  z.union([
    z.object({ kind: z.literal("method") }),
    z.object({ kind: z.literal("undefined") }),
    z
      .object({ kind: z.literal("value"), value: z.unknown().optional() })
      .refine((node) => node.value !== undefined),
    z.object({
      entries: z
        .record(keySchema, manifestSchema)
        .refine(
          (entries) =>
            Object.keys(entries).length <=
            desktopBrowserBridgeLimits.manifestEntries
        ),
      kind: z.literal("object"),
    }),
  ])
);

const invokeRequestSchema = z.object({
  args: argsSchema,
  kind: z.literal("invoke"),
  path: z.array(keySchema).min(1).max(desktopBrowserBridgeLimits.manifestDepth),
  requestId: identifierSchema,
});

const invokeRemoteRequestSchema = z.object({
  args: argsSchema,
  kind: z.literal("invoke-remote"),
  remoteFunctionId: identifierSchema,
  requestId: identifierSchema,
});

const requestSchema = z.discriminatedUnion("kind", [
  invokeRequestSchema,
  invokeRemoteRequestSchema,
]);

const hostRequestSchema = z.discriminatedUnion("kind", [
  invokeRequestSchema.extend({ clientId: identifierSchema }),
  invokeRemoteRequestSchema.extend({ clientId: identifierSchema }),
]);

export const bridgeResponseSchema = z.object({
  clientId: identifierSchema,
  error: z
    .object({ message: z.string(), reason: z.string().optional() })
    .optional(),
  requestId: identifierSchema,
  result: z.unknown().optional(),
});

const callbackSchema = z.object({
  args: argsSchema,
  callbackId: identifierSchema,
  clientId: identifierSchema,
});

export function parseBridgeManifest(value) {
  let parsed;
  try {
    parsed = manifestSchema.safeParse(value);
  } catch {
    return null;
  }
  if (!(parsed.success && isManifestWithinBounds(parsed.data, 0))) {
    return null;
  }
  return parsed.data;
}

export function parseBridgeHostRequest(value) {
  const parsed = hostRequestSchema.safeParse(value);
  if (!(parsed.success && isWithinBridgePayloadLimit(parsed.data.args))) {
    return null;
  }
  return parsed.data;
}

export function parseBridgeResponse(value) {
  const parsed = bridgeResponseSchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  return parsed.data;
}

export function parseBridgeCallback(value) {
  const parsed = callbackSchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  return parsed.data;
}

export function isWithinBridgePayloadLimit(value) {
  let json;
  try {
    json = JSON.stringify(value);
  } catch {
    return false;
  }
  if (typeof json !== "string") {
    return false;
  }
  if (json.length > desktopBrowserBridgeLimits.payloadBytes) {
    return false;
  }
  return (
    payloadEncoder.encode(json).byteLength <=
    desktopBrowserBridgeLimits.payloadBytes
  );
}

function isManifestWithinBounds(node, depth) {
  if (depth > desktopBrowserBridgeLimits.manifestDepth) {
    return false;
  }
  if (node.kind === "value") {
    return isWithinBridgePayloadLimit(node.value);
  }
  if (node.kind !== "object") {
    return true;
  }
  return Object.values(node.entries).every((child) =>
    isManifestWithinBounds(child, depth + 1)
  );
}

const payloadEncoder = new TextEncoder();

export const desktopBrowserBridgeRequestOutcome = Object.freeze({
  Accepted: "accepted",
  Invalid: "invalid",
  TooLarge: "too-large",
});

export function classifyBridgeRequest(value) {
  const parsed = requestSchema.safeParse(value);
  if (!parsed.success) {
    return { outcome: desktopBrowserBridgeRequestOutcome.Invalid };
  }
  if (!isWithinBridgePayloadLimit(parsed.data.args)) {
    return { outcome: desktopBrowserBridgeRequestOutcome.TooLarge };
  }
  return {
    outcome: desktopBrowserBridgeRequestOutcome.Accepted,
    request: parsed.data,
  };
}
