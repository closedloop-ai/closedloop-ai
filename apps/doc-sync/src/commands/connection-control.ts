import {
  type CloseEvent,
  Forbidden,
  ResetConnection,
} from "@hocuspocus/common";
import type { Connection, Hocuspocus } from "@hocuspocus/server";
import { log } from "@repo/observability/log";
import { RealtimeErrorCode } from "@repo/realtime-contract/error-codes";
import type { RevokeTarget } from "@repo/realtime-contract/internal";
import {
  REVOCATION_RETENTION_MS,
  type Revocation,
  type Revocations,
} from "@repo/realtime-contract/revocations";
import { DocSyncAuthError, documentChannelAddress } from "../auth/authorize";
import {
  type DocSyncConnectionContext,
  docSyncConnectionContextSchema,
} from "../auth/connection-hooks";
import { HEALTH_PROBE_TIMEOUT_MS, TIMEOUT_CODE } from "../http/health-probe";
import { errorCode } from "../storage/error-code";
import type { RevocationLog } from "../storage/revocation-log";
import { raceDeadline } from "./unload-waiter";

export const DOC_SYNC_REVOKE_APPLIED_EVENT = "doc_sync.revoke_applied";
export const DOC_SYNC_REVOKE_APPEND_FAILED_EVENT =
  "doc_sync.revoke_append_failed";
export const DOC_SYNC_DISCONNECT_APPLIED_EVENT = "doc_sync.disconnect_applied";

export const REVOKE_CLOSE_EVENT: CloseEvent = {
  code: Forbidden.code,
  reason: RealtimeErrorCode.Forbidden,
};

export type DocSyncRevokeResult = {
  closedConnections: number;
  appendFailed: boolean;
};

export type DocSyncConnectionControl = {
  revoke(target: RevokeTarget): Promise<DocSyncRevokeResult>;
  disconnectDocument(documentName: string): number;
};

export function createConnectionControl({
  hocuspocus,
  revocations,
  revocationLog,
  now = Date.now,
}: {
  hocuspocus: Pick<Hocuspocus, "documents">;
  revocations: Pick<Revocations, "record">;
  revocationLog?: Pick<RevocationLog, "append">;
  now?: () => number;
}): DocSyncConnectionControl {
  return {
    async revoke(target) {
      const revocation = { target, at: now() };
      revocations.record(revocation);
      const matches: Connection[] = [];
      for (const [documentName, document] of hocuspocus.documents) {
        for (const connection of document.getConnections()) {
          if (connectionMatches(target, documentName, connection.context)) {
            matches.push(connection);
          }
        }
      }
      const closedConnections = closeEach(matches, REVOKE_CLOSE_EVENT);
      log.info("Doc sync revoke applied", {
        event: DOC_SYNC_REVOKE_APPLIED_EVENT,
        target,
        closedConnections,
      });
      const failureCode = await appendFailureCode(revocationLog, revocation);
      if (failureCode === undefined) {
        return { closedConnections, appendFailed: false };
      }
      log.warn("Doc sync revoke not appended to the revocation log", {
        event: DOC_SYNC_REVOKE_APPEND_FAILED_EVENT,
        target,
        code: failureCode,
      });
      return { closedConnections, appendFailed: true };
    },
    disconnectDocument(documentName) {
      const closedConnections = closeEach(
        hocuspocus.documents.get(documentName)?.getConnections() ?? [],
        ResetConnection
      );
      log.info("Doc sync disconnect applied", {
        event: DOC_SYNC_DISCONNECT_APPLIED_EVENT,
        documentName,
        closedConnections,
      });
      return closedConnections;
    },
  };
}

function connectionMatches(
  target: RevokeTarget,
  documentName: string,
  context: unknown
): boolean {
  if ("channel" in target) {
    return documentChannelAddress(documentName) === target.channel;
  }
  const parsed = docSyncConnectionContextSchema.safeParse(context);
  if (!parsed.success) {
    return false;
  }
  return "userId" in target
    ? parsed.data.userId === target.userId
    : parsed.data.orgId === target.orgId;
}

export type DocSyncAdmissionGuard = {
  attach(documentName: string, connection: Connection): boolean;
  admitMessage(documentName: string, connection: Connection): Promise<void>;
};

export function createAdmissionGuard({
  revocations,
  now = Date.now,
}: {
  revocations: Pick<Revocations, "covers">;
  now?: () => number;
}): DocSyncAdmissionGuard {
  const attached = new WeakSet<Connection>();
  const contexts = new WeakMap<Connection, DocSyncConnectionContext | null>();

  const contextOf = (connection: Connection) => {
    let context = contexts.get(connection);
    if (context === undefined) {
      context =
        docSyncConnectionContextSchema.safeParse(connection.context).data ??
        null;
      contexts.set(connection, context);
    }
    return context;
  };

  const mustRefuse = (documentName: string, connection: Connection) => {
    const context = contextOf(connection);
    const address = documentChannelAddress(documentName);
    if (context === null || address === null) {
      return false;
    }
    if (
      revocations.covers(
        { sub: context.userId, iat: context.tokenIssuedAt },
        address
      )
    ) {
      return true;
    }
    return (
      !attached.has(connection) &&
      now() >= context.tokenIssuedAt * 1000 + REVOCATION_RETENTION_MS
    );
  };

  return {
    attach(documentName, connection) {
      if (mustRefuse(documentName, connection)) {
        closeEach([connection], REVOKE_CLOSE_EVENT);
        return true;
      }
      attached.add(connection);
      return false;
    },
    admitMessage(documentName, connection) {
      return mustRefuse(documentName, connection)
        ? Promise.reject(new DocSyncAuthError(RealtimeErrorCode.Forbidden))
        : Promise.resolve();
    },
  };
}

function closeEach(connections: Connection[], event: CloseEvent): number {
  for (const connection of connections) {
    connection.close(event);
    connection.webSocket.close(event.code, event.reason);
  }
  return connections.length;
}

const REVOKE_APPEND_TIMEOUT_MS = HEALTH_PROBE_TIMEOUT_MS;

async function appendFailureCode(
  revocationLog: Pick<RevocationLog, "append"> | undefined,
  revocation: Revocation
): Promise<string | undefined> {
  if (revocationLog === undefined) {
    return;
  }
  try {
    const appended = await raceDeadline(
      revocationLog.append(revocation),
      REVOKE_APPEND_TIMEOUT_MS,
      () => undefined
    );
    return appended ? undefined : TIMEOUT_CODE;
  } catch (error) {
    return errorCode(error);
  }
}
