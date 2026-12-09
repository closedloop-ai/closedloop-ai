import type { DesktopAuthStatus, SavedConfig } from "../../shared/contracts.js";
import { normalizeEnvironmentKey } from "../../shared/environment-key.js";
import {
  type CloudSocketStatus,
  type OnlineCloudSocketStatus,
  resolveOnlineComputeTargetId,
} from "../cloud/cloud-protocol.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import {
  type SignedInUserIdentity,
  sameUserIdentity,
} from "../util/user-identity.js";
import { isHttpAgentSessionSyncReady } from "./agent-session-sync-transport.js";

export type RetainedComputeTargetIdentity = {
  remember(
    identity: SignedInUserIdentity | null,
    apiOrigin: string,
    targetId: string,
    mintingApiOrigin?: string
  ): string | null;
  resolve(
    identity: SignedInUserIdentity | null,
    apiOrigin: string,
    onlineTargetId: string | null
  ): string | null;
  lastLiveTargetRefusal(): ComputeTargetRefusalReason | null;
  forget(): void;
};

export function createRetainedComputeTargetIdentity(): RetainedComputeTargetIdentity {
  let retained: {
    identity: SignedInUserIdentity | null;
    environmentKey: string | null;
    targetId: string;
  } | null = null;
  const isMintedElsewhere = (environmentKey: string | null): boolean =>
    retained !== null &&
    (environmentKey === null || retained.environmentKey !== environmentKey);
  const isIdentityBound = (targetId: string): boolean =>
    retained?.targetId === targetId && retained.identity !== null;
  let lastRefusal: ComputeTargetRefusalReason | null = null;
  const belongsToAnotherAccount = (
    identity: SignedInUserIdentity | null
  ): boolean =>
    retained?.identity != null &&
    identity != null &&
    !sameUserIdentity(retained.identity, identity);
  return {
    remember(identity, apiOrigin, targetId, mintingApiOrigin) {
      const previous = retained;
      const currentKey = normalizeEnvironmentKey(apiOrigin);
      const statedKey = mintingApiOrigin
        ? normalizeEnvironmentKey(mintingApiOrigin)
        : null;
      if (mintingApiOrigin && statedKey === null) {
        gatewayLog.warn(
          "agent-sync",
          `hello ack stated an unparseable mintingApiOrigin, falling back to the current origin: targetId=${targetId}, stated=${JSON.stringify(mintingApiOrigin.slice(0, 100))}`
        );
      }
      if (statedKey !== null && statedKey !== currentKey) {
        gatewayLog.warn(
          "agent-sync",
          `hello ack stated a minting origin this profile does not post to, so the target is refused until they agree: targetId=${targetId}, stated=${JSON.stringify(statedKey)}, current=${JSON.stringify(currentKey)}`
        );
      }
      const reAcked =
        previous !== null && previous.targetId === targetId ? previous : null;
      retained = {
        identity: identity ?? reAcked?.identity ?? null,
        environmentKey:
          statedKey ?? (reAcked ? reAcked.environmentKey : currentKey),
        targetId,
      };
      return retained.environmentKey;
    },
    resolve(identity, apiOrigin, onlineTargetId) {
      const environmentKey = normalizeEnvironmentKey(apiOrigin);
      if (
        isMintedElsewhere(environmentKey) &&
        (onlineTargetId === null || onlineTargetId === retained?.targetId)
      ) {
        lastRefusal = ComputeTargetRefusalReason.MintedElsewhere;
        return null;
      }
      if (onlineTargetId && !isIdentityBound(onlineTargetId)) {
        retained = { identity, environmentKey, targetId: onlineTargetId };
      }
      if (belongsToAnotherAccount(identity)) {
        lastRefusal = ComputeTargetRefusalReason.ForeignAccount;
        return null;
      }
      lastRefusal = null;
      if (onlineTargetId) {
        return onlineTargetId;
      }
      return retained?.identity && identity ? retained.targetId : null;
    },
    lastLiveTargetRefusal() {
      return lastRefusal;
    },
    forget() {
      retained = null;
      lastRefusal = null;
    },
  };
}

export type SessionSyncIdentitySources = {
  getIdentity: () => SignedInUserIdentity | null;
  getAuthStatus: () => DesktopAuthStatus;
  getApiOrigin: () => string;
  getCloudStatus: () => CloudSocketStatus;
};

export type SessionSyncIdentityAdapter = {
  computeTargetId(): string | null;
  authenticatedComputeTargetId(): string | null;
  onlineComputeTargetId(): string | null;
  cloudReadComputeTargetId(
    persisted: PersistedComputeTarget | null
  ): string | null;
  isHttpReady(): boolean;
  observabilityLaneIdentity(): {
    isHttpReady: () => boolean;
    getComputeTargetId: () => string | null;
    getRetainedComputeTargetId: () => string | null;
  };
  remember(
    online: Pick<OnlineCloudSocketStatus, "targetId" | "mintingApiOrigin">
  ): PersistedComputeTarget;
  lastLiveTargetRefusal(): ComputeTargetRefusalReason | null;
  forget(): void;
};

export function createSessionSyncIdentityAdapter(
  sources: SessionSyncIdentitySources
): SessionSyncIdentityAdapter {
  const retained = createRetainedComputeTargetIdentity();
  const online = () => resolveOnlineComputeTargetId(sources.getCloudStatus());
  const computeTargetId = () =>
    retained.resolve(sources.getIdentity(), sources.getApiOrigin(), online());
  const isHttpReady = () =>
    isHttpAgentSessionSyncReady({
      authStatus: sources.getAuthStatus(),
      hasComputeTargetIdentity: computeTargetId() !== null,
    });
  const authenticatedComputeTargetId = () =>
    isHttpReady() ? computeTargetId() : null;
  return {
    computeTargetId,
    authenticatedComputeTargetId,
    onlineComputeTargetId: online,
    cloudReadComputeTargetId: (persisted) =>
      online() ?? persistedTargetForOrigin(persisted, sources.getApiOrigin()),
    isHttpReady,
    observabilityLaneIdentity: () => ({
      isHttpReady,
      getComputeTargetId: online,
      getRetainedComputeTargetId: computeTargetId,
    }),
    remember: (online) => ({
      lastComputeTargetId: online.targetId,
      lastComputeTargetEnvironmentKey: retained.remember(
        sources.getIdentity(),
        sources.getApiOrigin(),
        online.targetId,
        online.mintingApiOrigin
      ),
    }),
    lastLiveTargetRefusal: () => retained.lastLiveTargetRefusal(),
    forget: () => retained.forget(),
  };
}

export type PersistedComputeTarget = Pick<
  SavedConfig,
  "lastComputeTargetId" | "lastComputeTargetEnvironmentKey"
>;

function persistedTargetForOrigin(
  persisted: PersistedComputeTarget | null,
  apiOrigin: string
): string | null {
  const currentKey = normalizeEnvironmentKey(apiOrigin);
  const mintedKey = normalizeEnvironmentKey(
    persisted?.lastComputeTargetEnvironmentKey
  );
  if (currentKey === null || mintedKey !== currentKey) {
    return null;
  }
  return persisted?.lastComputeTargetId ?? null;
}

export const ComputeTargetRefusalReason = {
  ForeignAccount: "foreign_account",
  MintedElsewhere: "minted_elsewhere",
} as const;
export type ComputeTargetRefusalReason =
  (typeof ComputeTargetRefusalReason)[keyof typeof ComputeTargetRefusalReason];
