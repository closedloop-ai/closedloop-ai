"use client";

import { HocuspocusProvider, WebSocketStatus } from "@hocuspocus/provider";
import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import { RealtimeErrorCode } from "@repo/realtime-contract/error-codes";
import {
  DocSyncFirstOpenSeed,
  type DocSyncTokenResponse,
  docSyncTokenResponseSchema,
  type IssuedRealtimeToken,
  issuedRealtimeTokenSchema,
} from "@repo/realtime-contract/protocol";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Doc, XmlElement } from "yjs";
import { z } from "zod";
import { DocSyncConfigContext } from "./doc-sync-config";
import { createDocSyncHeldToken } from "./doc-sync-held-token";

export type DocSyncRoomHandle = { provider: HocuspocusProvider; ydoc: Doc };

export type DocSyncRoomState = {
  room: DocSyncRoomHandle | null;
  failed: boolean;
};

const DocSyncRoomContext = createContext<DocSyncRoomState | undefined>(
  undefined
);

type DocSyncRoomProps = {
  roomId: string;
  readOnly?: boolean;
  children: ReactNode;
};

export function DocSyncRoom({
  roomId,
  readOnly = false,
  children,
}: Readonly<DocSyncRoomProps>) {
  const config = useContext(DocSyncConfigContext);
  const configRef = useRef(config);
  useLayoutEffect(() => {
    configRef.current = config;
  }, [config]);

  const [room, setRoom] = useState<DocSyncRoomHandle | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const fetchBody = (): Promise<unknown> => {
      const current = configRef.current;
      return current
        ? current.fetchToken(roomId)
        : Promise.reject(new Error("DocSyncConfigContext is not mounted"));
    };
    let disposed = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let reauthAttempt = 0;
    let reauthTimer: ReturnType<typeof setTimeout> | undefined;
    let handle: DocSyncRoomHandle | undefined;
    const heldToken = createDocSyncHeldToken({
      now: Date.now,
      random: Math.random,
      fetchToken: fetchBody,
      isConnected: () =>
        handle?.provider.configuration.websocketProvider.status ===
        WebSocketStatus.Connected,
      retryDelayMs: mintRetryDelay,
      onRenewalFailed: (error: unknown) => {
        if (disposed) {
          return false;
        }
        if (!isAccessRefusal(error)) {
          return true;
        }
        heldToken.discard();
        heldToken.stopRenewal();
        handle?.provider.disconnect();
        setFailed(true);
        return false;
      },
    });
    let presentedFresh = true;

    const onMintFailed = (error: unknown, retry: () => void) => {
      if (disposed) {
        return;
      }
      if (isRefusedMint(error)) {
        setFailed(true);
      } else {
        retry();
      }
    };

    const scheduleRetry = () => {
      if (disposed) {
        return;
      }
      const delay = mintRetryDelay(attempt);
      attempt += 1;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        connect();
      }, delay);
    };

    const cancelReauth = () => {
      clearTimeout(reauthTimer);
      reauthTimer = undefined;
    };

    const reauthenticate = (provider: HocuspocusProvider) => {
      fetchBody().then(
        (body: unknown) => {
          if (disposed) {
            return;
          }
          const parsed = issuedRealtimeTokenSchema.safeParse(body);
          if (!parsed.success) {
            setFailed(true);
            return;
          }
          heldToken.hold(parsed.data, { fresh: true });
          provider.sendToken().then(() => provider.startSync());
        },
        (error: unknown) => onMintFailed(error, () => scheduleReauth(provider))
      );
    };

    const scheduleReauth = (provider: HocuspocusProvider) => {
      cancelReauth();
      const delay = mintRetryDelay(reauthAttempt);
      reauthAttempt += 1;
      reauthTimer = setTimeout(() => {
        reauthTimer = undefined;
        const socket = provider.configuration.websocketProvider;
        if (!disposed && socket.status === WebSocketStatus.Connected) {
          reauthenticate(provider);
        }
      }, delay);
    };

    const mintForProvider = async (
      provider: HocuspocusProvider
    ): Promise<IssuedRealtimeToken> => {
      let body: unknown;
      try {
        body = await fetchBody();
      } catch (error) {
        onMintFailed(error, () => scheduleReauth(provider));
        throw error;
      }
      const parsed = issuedRealtimeTokenSchema.safeParse(body);
      if (!parsed.success) {
        if (!disposed) {
          setFailed(true);
        }
        throw parsed.error;
      }
      return parsed.data;
    };

    const onAuthenticationFailed = (
      provider: HocuspocusProvider,
      reason: string
    ) => {
      if (presentedFresh) {
        if (reason === RealtimeErrorCode.Forbidden) {
          scheduleReauth(provider);
        }
        return;
      }
      if (HELD_TOKEN_REFUSALS.has(reason)) {
        heldToken.discard();
        reauthenticate(provider);
      }
    };

    const open = (issued: DocSyncTokenResponse, url: string) => {
      heldToken.hold(issued, { fresh: true });
      const ydoc = new Doc();
      const provider = new HocuspocusProvider({
        url,
        name: roomId,
        document: ydoc,
        token: async () => {
          const taken = heldToken.take();
          if (taken !== undefined) {
            presentedFresh = taken.fresh;
            return taken.token;
          }
          presentedFresh = true;
          const minted = await mintForProvider(provider);
          heldToken.hold(minted, { fresh: false });
          return minted.token;
        },
      });
      if (issued.firstOpenSeed === DocSyncFirstOpenSeed.Unconfirmed) {
        const checkFirstSync = () => {
          provider.off("synced", checkFirstSync);
          if (!disposed && isEmptyDocument(ydoc)) {
            providersMissingContent.add(provider);
            provider.disconnect();
            setFailed(true);
          }
        };
        provider.on("synced", checkFirstSync);
      }
      provider.on("authenticationFailed", ({ reason }: { reason: string }) => {
        if (!disposed) {
          onAuthenticationFailed(provider, reason);
        }
      });
      provider.on("authenticated", () => {
        reauthAttempt = 0;
        cancelReauth();
        heldToken.startRenewal();
      });
      provider.on("disconnect", heldToken.stopRenewal);
      provider.on("open", cancelReauth);
      if (issued.ownerUrl !== undefined) {
        followOwner(provider, url);
      }
      handle = { provider, ydoc };
      setRoom(handle);
    };

    const followOwner = (provider: HocuspocusProvider, firstUrl: string) => {
      let currentUrl = firstUrl;
      let inFlight: object | undefined;
      let steps = 0;
      let notBefore = 0;
      const backOff = () => {
        notBefore = performance.now() + mintRetryDelay(steps);
        steps += 1;
      };
      provider.on("authenticated", () => {
        inFlight = undefined;
        steps = 0;
        notBefore = 0;
      });
      provider.on("close", () => {
        if (
          disposed ||
          inFlight !== undefined ||
          performance.now() < notBefore
        ) {
          return;
        }
        const lookup = {};
        inFlight = lookup;
        fetchBody()
          .then((body: unknown) => {
            if (disposed || inFlight !== lookup) {
              return;
            }
            backOff();
            const next = answeredUrl(body);
            if (next !== undefined && next !== currentUrl) {
              currentUrl = next;
              provider.configuration.websocketProvider.configuration.url = next;
            }
          })
          .catch(() => {
            if (inFlight === lookup) {
              backOff();
            }
          })
          .finally(() => {
            if (inFlight === lookup) {
              inFlight = undefined;
            }
          });
      });
    };

    const onMinted = (body: unknown) => {
      if (disposed) {
        return;
      }
      const parsed = docSyncTokenResponseSchema.safeParse(body);
      if (!parsed.success) {
        setFailed(true);
        return;
      }
      const target = parsed.data.ownerUrl ?? parsed.data.url;
      if (target) {
        open(parsed.data, target);
      } else {
        scheduleRetry();
      }
    };

    const connect = () => {
      fetchBody().then(onMinted, (error: unknown) =>
        onMintFailed(error, scheduleRetry)
      );
    };

    connect();
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      cancelReauth();
      heldToken.stopRenewal();
      setRoom(null);
      setFailed(false);
      handle?.provider.destroy();
      handle?.ydoc.destroy();
    };
  }, [roomId]);

  const self = config?.self ?? null;
  useEffect(() => {
    if (!room) {
      return;
    }
    room.provider.setAwarenessField(DocSyncAwarenessField.ReadOnly, readOnly);
    if (self) {
      room.provider.setAwarenessField(DocSyncAwarenessField.User, {
        id: self.id,
        color: self.color,
      });
    }
  }, [room, readOnly, self]);

  const value = useMemo(() => ({ room, failed }), [room, failed]);
  return (
    <DocSyncRoomContext.Provider value={value}>
      {children}
    </DocSyncRoomContext.Provider>
  );
}

export function useDocSyncRoom(): DocSyncRoomState | undefined {
  return useContext(DocSyncRoomContext);
}

export function useDocSyncIsSynced(): boolean {
  const provider = useDocSyncRoom()?.room?.provider;
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!provider) {
        return noop;
      }
      provider.on("synced", onChange);
      provider.on("status", onChange);
      return () => {
        provider.off("synced", onChange);
        provider.off("status", onChange);
      };
    },
    [provider]
  );
  return useSyncExternalStore(
    subscribe,
    () => provider?.isSynced === true && !providersMissingContent.has(provider),
    () => false
  );
}

export const DocSyncAwarenessField = {
  User: "user",
  ReadOnly: "readOnly",
} as const;

const MINT_RETRY_BASE_MS = 1000;
const MINT_RETRY_MAX_MS = 30_000;

const ACCESS_REFUSAL_STATUSES: ReadonlySet<number> = new Set([401, 403, 404]);

const HELD_TOKEN_REFUSALS: ReadonlySet<string> = new Set([
  RealtimeErrorCode.Unauthorized,
  RealtimeErrorCode.TokenExpired,
  RealtimeErrorCode.Forbidden,
]);

function noop() {}

const answeredMintFailureSchema = z.object({ status: z.number().int() });

function isRefusedMint(error: unknown): boolean {
  const answered = answeredMintFailureSchema.safeParse(error);
  return (
    answered.success &&
    answered.data.status >= 400 &&
    answered.data.status < 500
  );
}

function isAccessRefusal(error: unknown): boolean {
  const answered = answeredMintFailureSchema.safeParse(error);
  return answered.success && ACCESS_REFUSAL_STATUSES.has(answered.data.status);
}

function mintRetryDelay(attempt: number): number {
  return Math.min(MINT_RETRY_BASE_MS * 2 ** attempt, MINT_RETRY_MAX_MS);
}

const providersMissingContent = new WeakSet<HocuspocusProvider>();

const EMPTY_BLOCK_NODE_NAME = "paragraph";

function isEmptyDocument(ydoc: Doc): boolean {
  return ydoc
    .getXmlFragment(DOCUMENT_FRAGMENT_FIELD)
    .toArray()
    .every(
      (node) =>
        node instanceof XmlElement &&
        node.nodeName === EMPTY_BLOCK_NODE_NAME &&
        node.length === 0
    );
}

function answeredUrl(body: unknown): string | undefined {
  const parsed = docSyncTokenResponseSchema.safeParse(body);
  return parsed.success ? (parsed.data.ownerUrl ?? parsed.data.url) : undefined;
}
