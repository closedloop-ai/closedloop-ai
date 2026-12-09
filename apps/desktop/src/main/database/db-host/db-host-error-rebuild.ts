import {
  attachStorageExhaustionReason,
  isStorageExhaustionReason,
} from "../../../shared/storage-exhaustion.js";
import {
  DesktopMigrationError,
  toMigrationRefusalKind,
} from "../../lifecycle/migration-refusal.js";
import { type DbHostResponse, DbHostResponseKind } from "./db-host-protocol.js";

export function rebuildError(response: DbHostResponse): Error {
  if (
    response.kind === DbHostResponseKind.Result ||
    response.kind === DbHostResponseKind.Ready
  ) {
    const message = response.error?.message ?? "db-host error";
    const refusalKind = toMigrationRefusalKind(response.error?.refusalKind);
    const error =
      refusalKind === null
        ? new Error(message)
        : new DesktopMigrationError(refusalKind, message);
    if (response.error?.stack) {
      error.stack = response.error.stack;
    }
    if (refusalKind === null && response.error?.name) {
      error.name = response.error.name;
    }
    const storageReason = response.error?.storageExhaustionReason;
    if (isStorageExhaustionReason(storageReason)) {
      attachStorageExhaustionReason(error, storageReason);
    }
    return error;
  }
  return new Error("db-host error");
}
