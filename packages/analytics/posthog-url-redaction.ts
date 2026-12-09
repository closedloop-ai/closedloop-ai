import type { usePostHog } from "@posthog/next";
import { z } from "zod";
import { redactAnalyticsUrl } from "./redact-analytics-url";
import { ANALYTICS_REDACTION_MARKER } from "./sensitive-query-params";

type AnalyticsClient = NonNullable<ReturnType<typeof usePostHog>>;
type ClientConfig = AnalyticsClient["config"];
type BeforeSendConfig = NonNullable<ClientConfig["before_send"]>;
type BeforeSend = Extract<BeforeSendConfig, (event: never) => unknown>;
type CapturedEvent = NonNullable<ReturnType<BeforeSend>>;
type NetworkMasker = NonNullable<
  ClientConfig["session_recording"]["maskCapturedNetworkRequestFn"]
>;
type CapturedRequest = Parameters<NetworkMasker>[0];

const MAX_REDACTION_DEPTH = 12;

const REPLAY_PAYLOAD_KEY = "$snapshot_data";

const PERSISTED_PERSON_INFO_KEY = "$initial_person_info";
const PERSISTED_SESSION_PROPS_KEY = "$client_session_props";

const persistedPersonInfoSchema = z.looseObject({
  u: z.string(),
  r: z.string().optional(),
});
type PersistedPersonInfo = z.infer<typeof persistedPersonInfoSchema>;
const persistedSessionPropsSchema = z.looseObject({
  props: persistedPersonInfoSchema,
});

let redactionTarget: AnalyticsClient | undefined;
let lastSweptSessionId: string | undefined;

export function installAnalyticsUrlRedaction(client: AnalyticsClient): void {
  redactionTarget = client;
  remaskPersistedUrls(client);

  const existing = client.config.before_send;
  const chain = existing ? asArray(existing) : [];
  if (chain.includes(redactCapturedEvent)) {
    return;
  }

  client.set_config({
    before_send: [...chain, redactCapturedEvent],
    session_recording: {
      ...client.config.session_recording,
      maskCapturedNetworkRequestFn: maskCapturedNetworkRequest,
    },
  });
}

function asArray(value: BeforeSendConfig): BeforeSend[] {
  return Array.isArray(value) ? value : [value];
}

function redactCapturedEvent(
  event: CapturedEvent | null
): CapturedEvent | null {
  if (!event) {
    return event;
  }
  sweepPersistenceOnSessionRoll(event);

  const redacted: CapturedEvent = {
    ...event,
    properties: redactEventProperties(event.properties),
  };
  if (event.$set) {
    redacted.$set = redactProperties(event.$set, 0);
  }
  if (event.$set_once) {
    redacted.$set_once = redactProperties(event.$set_once, 0);
  }
  return redacted;
}

function maskCapturedNetworkRequest(request: CapturedRequest): CapturedRequest {
  return {
    ...request,
    name:
      typeof request.name === "string"
        ? redactAnalyticsUrl(request.name)
        : request.name,
    requestBody: null,
    responseBody: null,
  };
}

function redactProperties(
  properties: Record<string, unknown>,
  depth: number
): Record<string, unknown> {
  const entries = new Map<string, unknown>();
  for (const [key, value] of Object.entries(properties)) {
    const redactedKey = redactIfUrlLike(key);
    const redactedValue = redactUnknown(value, depth + 1);
    const existing = entries.get(redactedKey);
    entries.set(
      redactedKey,
      Array.isArray(existing) && Array.isArray(redactedValue)
        ? [...existing, ...redactedValue]
        : redactedValue
    );
  }
  return Object.fromEntries(entries);
}

function redactUnknown(value: unknown, depth: number): unknown {
  if (typeof value === "string") {
    return redactIfUrlLike(value);
  }
  if (depth > MAX_REDACTION_DEPTH) {
    return ANALYTICS_REDACTION_MARKER;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => redactUnknown(entry, depth + 1));
  }
  if (isPlainObject(value)) {
    return redactProperties(value, depth);
  }
  return value;
}

function redactIfUrlLike(value: string): string {
  return value.includes("?") ? redactAnalyticsUrl(value) : value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  );
}

function remaskPersistedUrls(client: AnalyticsClient): void {
  const persistence = client.persistence;
  if (!persistence) {
    return;
  }

  const updates: Record<string, unknown> = {};

  const personInfo = persistedPersonInfoSchema.safeParse(
    persistence.props[PERSISTED_PERSON_INFO_KEY]
  );
  if (personInfo.success) {
    const redacted = redactPersonInfo(personInfo.data);
    if (redacted) {
      updates[PERSISTED_PERSON_INFO_KEY] = redacted;
    }
  }

  const sessionProps = persistedSessionPropsSchema.safeParse(
    persistence.props[PERSISTED_SESSION_PROPS_KEY]
  );
  if (sessionProps.success) {
    const redacted = redactPersonInfo(sessionProps.data.props);
    if (redacted) {
      updates[PERSISTED_SESSION_PROPS_KEY] = {
        ...sessionProps.data,
        props: redacted,
      };
    }
  }

  if (Object.keys(updates).length > 0) {
    persistence.register(updates);
  }
}

function sweepPersistenceOnSessionRoll(event: CapturedEvent): void {
  const sessionId = event.properties.$session_id;
  if (typeof sessionId !== "string" || sessionId === lastSweptSessionId) {
    return;
  }
  lastSweptSessionId = sessionId;
  if (redactionTarget) {
    remaskPersistedUrls(redactionTarget);
  }
}

function redactEventProperties(
  properties: Record<string, unknown>
): Record<string, unknown> {
  if (!(REPLAY_PAYLOAD_KEY in properties)) {
    return redactProperties(properties, 0);
  }
  const { [REPLAY_PAYLOAD_KEY]: replayPayload, ...rest } = properties;
  return { ...redactProperties(rest, 0), [REPLAY_PAYLOAD_KEY]: replayPayload };
}

function redactPersonInfo(
  info: PersistedPersonInfo
): PersistedPersonInfo | undefined {
  const redacted: PersistedPersonInfo = {
    ...info,
    u: redactAnalyticsUrl(info.u),
  };
  if (typeof info.r === "string") {
    redacted.r = redactAnalyticsUrl(info.r);
  }
  if (redacted.u === info.u && redacted.r === info.r) {
    return;
  }
  return redacted;
}
