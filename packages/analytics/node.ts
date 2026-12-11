import { PostHog } from "posthog-node";
import { keys } from "./keys";
import {
  POSTHOG_TRACING_HEADERS,
  parsePostHogSessionId,
} from "./posthog-tracing-headers";

const { NEXT_PUBLIC_POSTHOG_KEY, NEXT_PUBLIC_POSTHOG_HOST } = keys();

const createNodeAnalytics = () => {
  if (!NEXT_PUBLIC_POSTHOG_KEY) {
    return {
      alias: () => {},
      capture: () => {},
      captureImmediate: () => Promise.resolve(),
      groupIdentify: () => {},
      identify: () => {},
      shutdown: () => Promise.resolve(),
      withContext: <T>(_data: unknown, fn: () => T) => fn(),
    } as unknown as PostHog;
  }

  return new PostHog(NEXT_PUBLIC_POSTHOG_KEY, {
    host: NEXT_PUBLIC_POSTHOG_HOST,
    flushAt: 1,
    flushInterval: 0,
  });
};

export const nodeAnalytics = createNodeAnalytics();

export function withPostHogRequestContext<T>(headers: Headers, fn: () => T): T {
  const sessionId = parsePostHogSessionId(
    headers.get(POSTHOG_TRACING_HEADERS.SessionId)
  );
  return sessionId ? nodeAnalytics.withContext({ sessionId }, fn) : fn();
}
