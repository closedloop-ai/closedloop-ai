import type * as DesktopSessionReplayClient from "@repo/analytics/desktop-session-replay";
import {
  DESKTOP_REPLAY_API_ORIGINS,
  DESKTOP_REPLAY_PATH_PREFIX,
} from "@repo/api/src/types/desktop-session-replay-pilot";
import { isUuidV4 } from "@repo/api/src/types/onboarding-analytics";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { z } from "zod";
import { DesktopAuthStatus } from "../../shared/contracts";
import type { DesktopReplayRecordingReport } from "../../shared/desktop-session-replay-bridge";
import { useRuntimeStatusValue } from "../hooks/use-runtime-status-poll";
import { RECORD_ID_ROUTE_PATTERNS } from "../navigation/route-table";
import { useDesktopAuthOptional } from "../shared-agent-sessions/desktop-auth-provider";

const runtimeStatusSchema = z.object({
  apiOrigin: z.string(),
  nodeUuid: z.string().refine(isUuidV4),
});

export function DesktopSessionReplay(): ReactNode {
  const authState = useDesktopAuthOptional()?.state;
  const signedIn = authState?.status === DesktopAuthStatus.Authenticated;
  const authGeneration = authState?.authGeneration;
  const client = useRef<ReplayClient | null>(null);
  useDiscardOnSignInFlip(authGeneration, client);
  return authGeneration === undefined ? null : (
    <RecordWhileGateOpen
      authGeneration={authGeneration}
      client={client}
      key={String(signedIn)}
      signedIn={signedIn}
    />
  );
}

function RecordWhileGateOpen({
  authGeneration,
  client,
  signedIn,
}: {
  authGeneration: number;
  client: RefObject<ReplayClient | null>;
  signedIn: boolean;
}): null {
  const [startedUnder] = useState(authGeneration);
  const target = useRuntimeStatusValue(true, readReplayTarget);
  const apiHost = target?.apiHost;
  const distinctId = target?.distinctId;

  useEffect(() => {
    if (!(apiHost && distinctId)) {
      return;
    }
    const replay: ReplayHandle = { cancelled: false };
    startReplay(
      replay,
      client,
      { apiHost, distinctId, recordIdRoutes: RECORD_ID_ROUTE_PATTERNS },
      { signedIn, authGeneration: startedUnder }
    ).catch(() => undefined);
    return () => {
      replay.cancelled = true;
      replay.stop?.();
    };
  }, [apiHost, distinctId, client, signedIn, startedUnder]);

  return null;
}

async function startReplay(
  replay: ReplayHandle,
  client: RefObject<ReplayClient | null>,
  options: DesktopSessionReplayClient.DesktopSessionReplayOptions,
  recording: DesktopReplayRecordingReport
): Promise<void> {
  const loaded = await import("@repo/analytics/desktop-session-replay");
  client.current = loaded;
  if (replay.cancelled) {
    return;
  }
  const previousBatchesAnswered = loaded.waitForSentDesktopReplayBatches();
  loaded.startDesktopSessionReplay(options);
  replay.stop = loaded.stopDesktopSessionReplay;
  await previousBatchesAnswered;
  if (!replay.cancelled) {
    await window.desktopApi.reportDesktopReplayRecording?.(recording);
  }
}

function readReplayTarget(
  status: unknown
): Omit<
  DesktopSessionReplayClient.DesktopSessionReplayOptions,
  "recordIdRoutes"
> | null {
  const runtimeStatus = runtimeStatusSchema.safeParse(status);
  if (!runtimeStatus.success) {
    return null;
  }
  const apiHost = resolveReplayApiHost(runtimeStatus.data.apiOrigin);
  return apiHost === null
    ? null
    : { apiHost, distinctId: runtimeStatus.data.nodeUuid };
}

function resolveReplayApiHost(apiOrigin: string): string | null {
  let origin: string;
  try {
    origin = new URL(apiOrigin).origin;
  } catch {
    return null;
  }
  const replayOrigin = DESKTOP_REPLAY_API_ORIGINS.find(
    (candidate) => candidate === origin
  );
  return replayOrigin === undefined
    ? null
    : `${replayOrigin}${DESKTOP_REPLAY_PATH_PREFIX}`;
}

type ReplayHandle = { cancelled: boolean; stop?: () => void };

type ReplayClient = typeof DesktopSessionReplayClient;

function useDiscardOnSignInFlip(
  authGeneration: number | undefined,
  client: RefObject<ReplayClient | null>
): void {
  const recordedGeneration = useRef(authGeneration);
  useLayoutEffect(() => {
    if (recordedGeneration.current === authGeneration) {
      return;
    }
    recordedGeneration.current = authGeneration;
    client.current?.discardDesktopSessionReplay();
  }, [authGeneration, client]);
}
