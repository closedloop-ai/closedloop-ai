import { stalePriorityConflict } from "@repo/api/src/types/artifact-priority-mutation";
import type { Priority } from "@repo/api/src/types/common";
import { ApiError } from "@repo/app/shared/api/api-error";
import {
  type LocalPriorityWriteResult,
  LocalPriorityWriteStatus,
} from "../../shared/local-priority-write-contract";

export function resolveLocalPriorityWrite(
  result: LocalPriorityWriteResult,
  notFound: () => ApiError
): Priority | null {
  switch (result.status) {
    case LocalPriorityWriteStatus.Written:
      return result.priority;
    case LocalPriorityWriteStatus.Stale: {
      const conflict = stalePriorityConflict([]);
      throw new ApiError(conflict.message, conflict.status, conflict.code);
    }
    case LocalPriorityWriteStatus.NotFound:
      throw notFound();
    default:
      return assertNever(result);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled local priority write result: ${String(value)}`);
}
