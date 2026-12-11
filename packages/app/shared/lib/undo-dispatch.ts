import { batchMutationResponseSchema } from "@repo/api/src/types/batch-mutation-result";
import {
  type UndoApiCall,
  UndoApiMethod,
} from "@repo/api/src/types/undo-command";
import { ApiError } from "../api/api-error";
import type { ApiClient } from "../api/create-api-client";

type UndoCallDispatcher = (
  client: ApiClient,
  call: UndoApiCall
) => Promise<unknown>;

const UNDO_CALL_DISPATCHERS = {
  [UndoApiMethod.Post]: (client, call) =>
    client.post(call.path, call.body ?? {}),
  [UndoApiMethod.Put]: (client, call) => client.put(call.path, call.body ?? {}),
  [UndoApiMethod.Patch]: (client, call) =>
    client.patch(call.path, call.body ?? {}),
  [UndoApiMethod.Delete]: (client, call) => client.delete(call.path),
} as const satisfies Readonly<Record<UndoApiMethod, UndoCallDispatcher>>;

export async function dispatchUndoCalls(
  client: ApiClient,
  calls: readonly UndoApiCall[],
  isCurrent: () => boolean = () => true
): Promise<void> {
  for (const call of calls) {
    if (!isCurrent()) {
      return;
    }
    const data = await UNDO_CALL_DISPATCHERS[call.method](client, call);
    if (call.path.endsWith("/v2")) {
      throwOnRefusedItem(data);
    }
  }
}

function throwOnRefusedItem(data: unknown): void {
  for (const result of batchMutationResponseSchema.parse(data).results) {
    if (result.code !== undefined) {
      throw new ApiError(result.message, result.status, {
        code: result.code,
        data,
      });
    }
  }
}
