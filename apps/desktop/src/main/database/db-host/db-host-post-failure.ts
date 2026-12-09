import {
  DbHostDataCloneError,
  type DbHostRequest,
  DbHostRequestKind,
  isPendingCorrelatedRequest,
} from "./db-host-protocol.js";

type RejectablePending = {
  reject: (error: Error) => void;
};

export function handleDbHostPostFailure(params: {
  request: DbHostRequest;
  error: unknown;
  pending: Map<number, RejectablePending>;
  onLog: (message: string) => void;
}): void {
  const { request, error, pending, onLog } = params;
  const op =
    request.kind === DbHostRequestKind.Invoke ? request.op : request.kind;
  const cloneError = new DbHostDataCloneError(op, error);
  const id = isPendingCorrelatedRequest(request) ? request.id : undefined;
  const correlated = id === undefined ? undefined : pending.get(id);
  if (correlated && id !== undefined) {
    pending.delete(id);
    correlated.reject(cloneError);
    return;
  }
  onLog(cloneError.message);
}

export function rejectAll(abandoned: RejectablePending[], error: Error): void {
  for (const pending of abandoned) {
    pending.reject(error);
  }
}
