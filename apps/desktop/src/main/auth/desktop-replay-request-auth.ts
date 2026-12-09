import {
  DESKTOP_REPLAY_API_ORIGINS,
  DESKTOP_REPLAY_PATH_PREFIX,
  DESKTOP_REPLAY_SNAPSHOT_PATH,
} from "@repo/api/src/types/desktop-session-replay-pilot";
import type { Session } from "electron";
import { z } from "zod";
import type { DesktopReplayRecordingReport } from "../../shared/desktop-session-replay-bridge.js";

const REPLAY_SNAPSHOT_PATHNAME = `${DESKTOP_REPLAY_PATH_PREFIX}${DESKTOP_REPLAY_SNAPSHOT_PATH}`;
const AUTHORIZATION_HEADER = /^authorization$/i;

export const DESKTOP_REPLAY_REQUEST_URL_PATTERNS =
  DESKTOP_REPLAY_API_ORIGINS.map(
    (origin) => `${origin}${REPLAY_SNAPSHOT_PATHNAME}*`
  );

export type DesktopReplayRequestAuthDeps = {
  getAccessToken: (origin: string) => Promise<string | null>;
  resolveApiOrigin: () => string;
  isRecordingSignInCurrent: () => boolean;
};

export type DesktopReplayRequest = {
  url: string;
  method: string;
  requestHeaders: Record<string, string>;
};

export function installDesktopReplayRequestAuth(
  options: DesktopReplayRequestAuthDeps & { session: Session }
): void {
  options.session.webRequest.onBeforeSendHeaders(
    { urls: DESKTOP_REPLAY_REQUEST_URL_PATTERNS },
    (details, callback) => {
      authorizeDesktopReplayRequest(details, options).then(
        (requestHeaders) =>
          callback(requestHeaders ? { requestHeaders } : { cancel: true }),
        () =>
          callback(
            options.isRecordingSignInCurrent()
              ? { requestHeaders: details.requestHeaders }
              : { cancel: true }
          )
      );
    }
  );
}

export async function authorizeDesktopReplayRequest(
  request: DesktopReplayRequest,
  deps: DesktopReplayRequestAuthDeps
): Promise<Record<string, string> | null> {
  const url = new URL(request.url);
  if (
    request.method !== "POST" ||
    url.pathname !== REPLAY_SNAPSHOT_PATHNAME ||
    url.origin !== deps.resolveApiOrigin()
  ) {
    return request.requestHeaders;
  }
  if (!deps.isRecordingSignInCurrent()) {
    return null;
  }
  const accessToken = await deps.getAccessToken(url.origin);
  if (!deps.isRecordingSignInCurrent()) {
    return null;
  }
  if (!accessToken) {
    return request.requestHeaders;
  }
  const headers = Object.fromEntries(
    Object.entries(request.requestHeaders).filter(
      ([name]) => !AUTHORIZATION_HEADER.test(name)
    )
  );
  return { ...headers, Authorization: `Bearer ${accessToken}` };
}

export function createDesktopReplayRecordingFence(
  isSignedIn: () => boolean,
  authGeneration: () => number | undefined
) {
  let recording: DesktopReplayRecordingReport | null = null;
  return {
    report: (payload: unknown): void => {
      const report = recordingReportSchema.safeParse(payload);
      if (report.success) {
        recording = report.data;
      }
    },
    isCurrent: () =>
      recording?.authGeneration !== undefined &&
      recording.authGeneration === authGeneration() &&
      recording.signedIn === isSignedIn(),
  };
}

const recordingReportSchema = z.object({
  signedIn: z.boolean(),
  authGeneration: z.number().int().nonnegative().optional(),
}) satisfies z.ZodType<DesktopReplayRecordingReport>;
