import { DeliveryContributorRole, DeliveryItemType } from "@repo/database";
import {
  PenseroDeliveryItemType,
  PenseroDeliveryRole,
  PenseroInteractionKind,
} from "@repo/pensero/delivery-contract";
import type { ResolvedDeliveryRow } from "@repo/pensero/delivery-interaction-join";
import type { NormalizedDeliveryPoint } from "./delivery-point-record";

const STORED_ITEM_TYPE: Record<PenseroDeliveryItemType, DeliveryItemType> = {
  [PenseroDeliveryItemType.PullRequest]: DeliveryItemType.PULL_REQUEST,
  [PenseroDeliveryItemType.PullRequestReview]:
    DeliveryItemType.PULL_REQUEST_REVIEW,
  [PenseroDeliveryItemType.Messaging]: DeliveryItemType.MESSAGING,
  [PenseroDeliveryItemType.Ticket]: DeliveryItemType.TICKET,
  [PenseroDeliveryItemType.Other]: DeliveryItemType.OTHER,
};

const STORED_ROLE: Record<PenseroDeliveryRole, DeliveryContributorRole> = {
  [PenseroDeliveryRole.Creator]: DeliveryContributorRole.CREATOR,
  [PenseroDeliveryRole.Reviewer]: DeliveryContributorRole.REVIEWER,
  [PenseroDeliveryRole.Assignee]: DeliveryContributorRole.ASSIGNEE,
  [PenseroDeliveryRole.Other]: DeliveryContributorRole.OTHER,
};

export function toNormalizedDeliveryPoint(
  resolved: ResolvedDeliveryRow
): NormalizedDeliveryPoint {
  const row = resolved.row;
  return {
    providerItemId: row.itemId,
    providerInteractionId:
      row.interaction?.kind === PenseroInteractionKind.PullRequest
        ? row.interaction.id
        : null,
    itemType: STORED_ITEM_TYPE[row.itemType],
    rawItemType: row.rawItemType,
    role: STORED_ROLE[row.role],
    rawRole: row.rawRole,
    points: row.points,
    deliveredOn: row.deliveredOn,
    title: row.title,
    providerPersonId: row.person.providerPersonId,
    personEmail: row.person.email,
  };
}
