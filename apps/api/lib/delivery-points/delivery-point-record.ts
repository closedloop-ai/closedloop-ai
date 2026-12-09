import type { DeliveryContributorRole, DeliveryItemType } from "@repo/database";

export type NormalizedDeliveryPoint = {
  readonly providerItemId: string;
  readonly providerInteractionId: string | null;
  readonly itemType: DeliveryItemType;
  readonly rawItemType: string;
  readonly role: DeliveryContributorRole;
  readonly rawRole: string;
  readonly points: number;
  readonly deliveredOn: string;
  readonly title: string;
  readonly providerPersonId: string;
  readonly personEmail: string;
};
