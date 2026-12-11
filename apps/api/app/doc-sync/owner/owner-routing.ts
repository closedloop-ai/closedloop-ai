import type { OwnersResponse } from "@repo/realtime-contract/doc-sync-internal";
import {
  DOC_SYNC_INTERNAL_DOCUMENTS_PATH,
  docSyncOwnerInternalPath,
} from "@repo/realtime-contract/doc-sync-internal";
import { pickOwnerSlot } from "./pick-owner";

export function ownerSlotFor(
  documentName: string,
  owners: OwnersResponse["owners"]
): number | undefined {
  return pickOwnerSlot(
    documentName,
    owners.filter((owner) => !owner.draining).map((owner) => owner.slot)
  );
}

export function ownerPathFor(
  path: string,
  owners: OwnersResponse["owners"]
): string {
  const documentName = documentNameIn(path);
  const slot =
    documentName === undefined ? undefined : ownerSlotFor(documentName, owners);
  return slot === undefined ? path : docSyncOwnerInternalPath(path, slot);
}

function documentNameIn(path: string): string | undefined {
  if (!path.startsWith(`${DOC_SYNC_INTERNAL_DOCUMENTS_PATH}/`)) {
    return;
  }
  const [name] = path
    .slice(DOC_SYNC_INTERNAL_DOCUMENTS_PATH.length + 1)
    .split("/");
  return name === "" ? undefined : name;
}
