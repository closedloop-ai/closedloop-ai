import {
  isKeylessTelemetrySignal,
  KEYLESS_TELEMETRY_CONTENT_TYPE,
  KEYLESS_TELEMETRY_MAX_BODY_BYTES,
  KeylessTelemetryRejectionReason,
  type KeylessTelemetrySignal,
} from "@closedloop-ai/shared-platform/keyless-telemetry";
import { z } from "zod";

export const KEYLESS_TELEMETRY_NAMESPACE = "/telemetry";

export const KEYLESS_TELEMETRY_HANDSHAKE_EVENT = "telemetry.session.create";

export const KEYLESS_TELEMETRY_EXPORT_EVENT = "telemetry.otlp.export";

export const KEYLESS_TELEMETRY_SESSION_TTL_MS = 5 * 60 * 1000;

export const KEYLESS_TELEMETRY_MAX_ACTIVE_SESSIONS = 10_000;

export const KEYLESS_TELEMETRY_SESSION_RATE_LIMIT_PER_MINUTE = 120;

export const KEYLESS_TELEMETRY_INSTALLATION_RATE_LIMIT_PER_MINUTE = 300;

export const KEYLESS_TELEMETRY_IP_RATE_LIMIT_PER_MINUTE = 600;

export const KEYLESS_TELEMETRY_COLLECTOR_DIAGNOSTIC_MAX_BYTES = 1024;

export const keylessTelemetrySessionRequestSchema = z
  .object({
    appInstallationId: z.string().min(1).max(256),
    serviceVersion: z.string().min(1).max(128).optional(),
    deploymentEnvironmentName: z.string().min(1).max(128).optional(),
  })
  .strict();

export type KeylessTelemetrySessionRequest = z.infer<
  typeof keylessTelemetrySessionRequestSchema
>;

export type KeylessTelemetrySessionAck =
  | {
      accepted: true;
      sessionId: string;
      exportEvent: typeof KEYLESS_TELEMETRY_EXPORT_EVENT;
      acceptedSignals: readonly KeylessTelemetrySignal[];
      maxBodyBytes: number;
      ttlMs: number;
    }
  | { accepted: false; reason: KeylessTelemetryRejectionReason };

export type KeylessTelemetryEnvelope = {
  sessionId: string;
  signal: KeylessTelemetrySignal;
  contentType: string;
  body: Uint8Array;
};

const keylessTelemetryEnvelopeShape = {
  sessionId: z.string().min(1).max(256),
  signal: z.string().min(1).max(32),
  contentType: z.string().min(1).max(128),
  body: z.instanceof(Uint8Array),
} satisfies Record<keyof KeylessTelemetryEnvelope, z.ZodTypeAny>;

export const keylessTelemetryEnvelopeSchema = z
  .object(keylessTelemetryEnvelopeShape)
  .strict();

export type KeylessTelemetryExportAck =
  | { accepted: true }
  | {
      accepted: false;
      reason: KeylessTelemetryRejectionReason;
      retryAfterSeconds?: number;
    };

export type KeylessTelemetrySessionValidation =
  | { ok: true; request: KeylessTelemetrySessionRequest }
  | { ok: false; reason: KeylessTelemetryRejectionReason };

export function validateKeylessTelemetrySessionRequest(
  value: unknown
): KeylessTelemetrySessionValidation {
  const parsed = keylessTelemetrySessionRequestSchema.safeParse(value);
  if (!parsed.success) {
    return {
      ok: false,
      reason: KeylessTelemetryRejectionReason.InvalidRequest,
    };
  }
  return { ok: true, request: parsed.data };
}

export type KeylessTelemetryEnvelopeValidation =
  | { ok: true; envelope: KeylessTelemetryEnvelope }
  | { ok: false; reason: KeylessTelemetryRejectionReason };

export function validateKeylessTelemetryEnvelope(
  value: unknown,
  maxBodyBytes: number = KEYLESS_TELEMETRY_MAX_BODY_BYTES
): KeylessTelemetryEnvelopeValidation {
  const parsed = keylessTelemetryEnvelopeSchema.safeParse(value);
  if (!parsed.success) {
    return {
      ok: false,
      reason: KeylessTelemetryRejectionReason.InvalidRequest,
    };
  }
  const { sessionId, signal, contentType, body } = parsed.data;

  if (contentType !== KEYLESS_TELEMETRY_CONTENT_TYPE) {
    return {
      ok: false,
      reason: KeylessTelemetryRejectionReason.InvalidContentType,
    };
  }
  if (!isKeylessTelemetrySignal(signal)) {
    return {
      ok: false,
      reason: KeylessTelemetryRejectionReason.UnsupportedSignal,
    };
  }
  if (body.byteLength > maxBodyBytes) {
    return {
      ok: false,
      reason: KeylessTelemetryRejectionReason.PayloadTooLarge,
    };
  }

  return {
    ok: true,
    envelope: { sessionId, signal, contentType, body },
  };
}
