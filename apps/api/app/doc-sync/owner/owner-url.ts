import {
  docSyncOwnerSocketPath,
  type OwnersResponse,
} from "@repo/realtime-contract/doc-sync-internal";
import { ownerSlotFor } from "./owner-routing";

export function ownerUrlFor(
  documentName: string,
  url: string,
  owners: OwnersResponse["owners"]
): string | undefined {
  const slot = ownerSlotFor(documentName, owners);
  return slot === undefined
    ? undefined
    : `${url.replace(TRAILING_SLASHES, "")}${docSyncOwnerSocketPath(slot)}`;
}

const TRAILING_SLASHES = /\/+$/;
