import { ResetConnection } from "@hocuspocus/common";
import { Database } from "@hocuspocus/extension-database";
import {
  type Extension,
  type onAuthenticatePayload,
  Server,
} from "@hocuspocus/server";
import {
  createInternalOidcVerifier,
  type InternalOidcVerifier,
} from "@repo/http-service/internal-oidc";
import { createInternalStsVerifier } from "@repo/http-service/internal-sts";
import { log } from "@repo/observability/log";
import { DOC_SYNC_INTERNAL_STS_AUDIENCE } from "@repo/realtime-contract/doc-sync-internal";
import {
  createRevocations,
  type Revocation,
} from "@repo/realtime-contract/revocations";
import {
  authenticateWithToken,
  refuseDisallowedOrigin,
} from "./auth/connection-hooks";
import {
  createUpgradePacing,
  UPGRADE_BURST,
  UPGRADE_MAX_QUEUED,
  UPGRADE_MAX_WAIT_MS,
  UPGRADE_REFILL_PER_SECOND,
  type UpgradePacingLimit,
} from "./auth/upgrade-pacing";
import type { CallbackSigner } from "./callbacks/callback-sender";
import { changeCallbacksFor } from "./callbacks/change-callbacks";
import {
  createAdmissionGuard,
  createConnectionControl,
} from "./commands/connection-control";
import {
  createDocumentCommands,
  type DocSyncCommands,
} from "./commands/document-commands";
import { createNeverStoredTracker } from "./commands/first-open-seed";
import { revertClientMetaWrites } from "./commands/version-seed";
import type { DocSyncEnv } from "./env";
import { guardExtension } from "./hooks/hook-guard";
import { createDocSyncHttpApp } from "./http/app";
import { startHealthProbe } from "./http/health-probe";
import { createLocalInternalVerifier } from "./http/internal-local-key";
import { honoRequestHook } from "./http/request-hook";
import { createInMemoryStsReplayCache } from "./http/sts-replay-cache";
import { createShutdown } from "./lifecycle/shutdown";
import type { OwnerSlots } from "./spike/owner-slots";
import {
  type BusClient,
  busStsReplayCache,
  redisBusExtension,
  redisClientFactory,
} from "./spike/redis-bus";
import { DocSyncSpikeArm, type DocSyncSpikeConfig } from "./spike/spike-env";
import type { DocumentStorage } from "./storage/document-storage";
import { instrumentedStorage } from "./storage/instrumented-storage";
import { storeOrRetryLater } from "./storage/retry-failed-store";
import type { RevocationLog } from "./storage/revocation-log";
import { startGaugeReporter } from "./telemetry/gauges";

const STORE_DEBOUNCE_MS = 2000;
const STORE_MAX_DEBOUNCE_MS = 10_000;

export type DocSyncServerDeps = {
  onAuthenticate?: (payload: onAuthenticatePayload) => Promise<unknown>;
  flushLogs?: () => Promise<void>;
  verifyInternalOidc?: InternalOidcVerifier;
  stsFetch?: typeof fetch;
  deleteUnloadDeadlineMs?: number;
  bootRevocations?: readonly Revocation[];
  revocationLog?: Pick<RevocationLog, "append">;
  ownerSlots?: OwnerSlots;
  createBusClient?: () => BusClient;
  extensions?: readonly Extension[];
  gaugeIntervalMs?: number;
  now?: () => number;
  signChangeCallback?: CallbackSigner;
  upgradePacing?: UpgradePacingLimit;
};

export function createDocSyncServer(
  env: Pick<
    DocSyncEnv,
    | "port"
    | "shutdownDeadlineMs"
    | "tokenPublicKeys"
    | "allowedOrigins"
    | "internalOidc"
    | "internalSts"
    | "internalLocalKeys"
    | "callbacks"
  > & { spike?: DocSyncSpikeConfig },
  storage: DocumentStorage,
  deps: DocSyncServerDeps = {}
): {
  server: Server;
  shutdown: () => Promise<void>;
  commands: DocSyncCommands;
} {
  const spike = env.spike ?? { arm: DocSyncSpikeArm.Off };
  const createBusClient =
    spike.arm === DocSyncSpikeArm.OptionA
      ? (deps.createBusClient ?? redisClientFactory(spike.redisBus))
      : undefined;
  const redisBus = createBusClient && redisBusExtension(createBusClient);
  const sharedReplayCache =
    createBusClient && env.internalSts !== undefined
      ? busStsReplayCache(createBusClient)
      : undefined;
  const { ownerSlots } = deps;
  const revocations = createRevocations(deps.now);
  for (const revocation of deps.bootRevocations ?? []) {
    revocations.record(revocation);
  }
  const admission = createAdmissionGuard({ revocations, now: deps.now });
  const guardedStorage = instrumentedStorage(storage);
  const neverStored = createNeverStoredTracker();
  const commandsExtension: Extension = {
    afterLoadDocument: ({ document }) => {
      revertClientMetaWrites(document);
      neverStored.watch(document);
      return Promise.resolve();
    },
    connected: async ({ documentName, instance, connection }) => {
      let deleted: boolean;
      try {
        deleted = await guardedStorage.isDeleted(documentName);
      } catch (error) {
        connection.close(ResetConnection);
        throw error;
      }
      if (deleted) {
        instance.closeConnections(documentName);
      } else {
        admission.attach(documentName, connection);
      }
    },
    beforeHandleMessage: ({ documentName, connection }) =>
      admission.admitMessage(documentName, connection),
    afterUnloadDocument: ({ documentName }) => {
      documentUnloaded(documentName);
      neverStored.forget(documentName);
      return Promise.resolve();
    },
  };
  const refuseOrigin = refuseDisallowedOrigin(env.allowedOrigins);
  const pacing = createUpgradePacing({
    ...(deps.upgradePacing ?? {
      burst: UPGRADE_BURST,
      refillPerSecond: UPGRADE_REFILL_PER_SECOND,
      maxWaitMs: UPGRADE_MAX_WAIT_MS,
      maxQueued: UPGRADE_MAX_QUEUED,
    }),
    now: deps.now,
  });
  const connectionHooks: Extension = {
    onRequest: (payload) => requestHook(payload),
    onUpgrade: async (payload) => {
      await refuseOrigin(payload);
      await pacing.onUpgrade(payload);
    },
    onAuthenticate:
      deps.onAuthenticate ??
      authenticateWithToken(env.tokenPublicKeys, {
        revocations,
        isDeleted: guardedStorage.isDeleted,
      }),
  };
  const database = new Database({
    fetch: async ({ documentName }) => {
      const state = await guardedStorage.fetch(documentName);
      if (state === null) {
        neverStored.markLoadedFromNull(documentName);
      }
      return state;
    },
    store: (payload) =>
      storeOrRetryLater(payload, () =>
        guardedStorage.store(payload.documentName, payload.state)
      ),
  });
  const callbacks = changeCallbacksFor(env.callbacks, {
    isDeleted: guardedStorage.isDeleted,
    sign: deps.signChangeCallback,
  });
  const server = new Server({
    port: env.port,
    name: "doc-sync",
    quiet: true,
    stopOnSignals: false,
    debounce: STORE_DEBOUNCE_MS,
    maxDebounce: STORE_MAX_DEBOUNCE_MS,
    extensions: [
      guardExtension(connectionHooks, "doc-sync-connection"),
      ...(callbacks
        ? [guardExtension(callbacks.extension, "doc-sync-change-callbacks")]
        : []),
      ...(redisBus ? [guardExtension(redisBus, "doc-sync-redis-bus")] : []),
      guardExtension(database, "doc-sync-database"),
      guardExtension(commandsExtension, "doc-sync-commands"),
      ...(deps.extensions ?? []).map((each) =>
        guardExtension(each, "injected")
      ),
    ],
  });
  const stopGauges = startGaugeReporter(
    {
      openDocuments: () => server.hocuspocus.getDocumentsCount(),
      connections: () => server.hocuspocus.getConnectionsCount(),
    },
    deps.gaugeIntervalMs
  );
  const stopHealthProbe = startHealthProbe({ ping: storage.ping });
  const { commands, documentUnloaded } = createDocumentCommands({
    hocuspocus: server.hocuspocus,
    storage: guardedStorage,
    neverStored,
    unloadDeadlineMs: deps.deleteUnloadDeadlineMs,
  });
  const requestHook = honoRequestHook(
    createDocSyncHttpApp({
      verifyOidc: deps.verifyInternalOidc ?? internalBearerVerifier(env),
      verifySts:
        env.internalSts === undefined
          ? undefined
          : createInternalStsVerifier(env.internalSts, {
              audience: DOC_SYNC_INTERNAL_STS_AUDIENCE,
              replayCache:
                sharedReplayCache?.cache ??
                createInMemoryStsReplayCache(deps.now),
              fetch: deps.stsFetch,
              now: deps.now,
            }),
      commands,
      owners: ownerSlots && (() => ownerSlots.owners()),
      connections: createConnectionControl({
        hocuspocus: server.hocuspocus,
        revocations,
        revocationLog: deps.revocationLog,
        now: deps.now,
      }),
    }),
    { stripOwnerPrefix: spike.arm === DocSyncSpikeArm.OptionB2 }
  );
  const shutdown = createShutdown({
    destroy: () => {
      pacing.close();
      return server.destroy();
    },
    stopGauges,
    drainOwner: ownerSlots && (() => ownerSlots.drain()),
    leaveOwnerTargets: ownerSlots && (() => ownerSlots.leave()),
    closeStorage: () => {
      stopHealthProbe();
      ownerSlots?.release();
      sharedReplayCache?.close();
      return storage.close();
    },
    flushCallbacks: callbacks?.flush,
    deadlineMs: env.shutdownDeadlineMs,
    flushLogs: deps.flushLogs,
  });
  return { server, shutdown, commands };
}

export const HTTP_SERVER_ERROR_EVENT = "doc_sync.http_server_error";
export const DOC_SYNC_INTERNAL_OIDC_JWKS_UNAVAILABLE_EVENT =
  "doc_sync.internal_oidc_jwks_unavailable";
export const DOC_SYNC_INTERNAL_LOCAL_KEY_VERIFIER_SELECTED_EVENT =
  "doc_sync.internal_local_key_verifier_selected";

function internalBearerVerifier(
  env: Pick<DocSyncEnv, "internalOidc" | "internalLocalKeys">
): InternalOidcVerifier {
  if (env.internalLocalKeys === undefined) {
    return createInternalOidcVerifier(env.internalOidc, {
      unavailableEvent: DOC_SYNC_INTERNAL_OIDC_JWKS_UNAVAILABLE_EVENT,
    });
  }
  log.info(
    "Doc sync /internal/* verifies the per-run test key in place of Vercel OIDC",
    { event: DOC_SYNC_INTERNAL_LOCAL_KEY_VERIFIER_SELECTED_EVENT }
  );
  return createLocalInternalVerifier(
    env.internalLocalKeys,
    env.internalOidc.audience
  );
}
