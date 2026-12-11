import type { CustomFieldReferenceTarget } from "@repo/api/src/types/custom-field";
import {
  CustomFieldType,
  resolvesDisplayValueOnRead,
} from "@repo/api/src/types/custom-field";
import type { BasicUser } from "@repo/api/src/types/user";
import { orderRowsByIdFrom } from "@/lib/order-rows-by";

export const MULTI_VALUE_DISPLAY_SEPARATOR = ", ";

export function formatPersonName(person: {
  firstName: string | null;
  lastName: string | null;
}): string {
  const first = person.firstName?.trim() ?? "";
  const lastInitial = person.lastName?.[0] ?? "";
  if (!first) {
    return lastInitial ? `${lastInitial}.` : "";
  }
  return lastInitial ? `${first} ${lastInitial}.` : first;
}

export function formatPeopleDisplayValue(people: BasicUser[]): string {
  return people
    .map(formatPersonName)
    .filter(Boolean)
    .join(MULTI_VALUE_DISPLAY_SEPARATOR);
}

export function formatReferenceDisplayValue(
  targets: CustomFieldReferenceTarget[]
): string {
  return targets
    .map((target) => target.slug ?? target.name)
    .join(MULTI_VALUE_DISPLAY_SEPARATOR);
}

type DisplayValueContext = {
  referenceValues: CustomFieldReferenceTarget[];
  peopleValues: BasicUser[];
};

type DisplayValueResolver = (context: DisplayValueContext) => string;

const DISPLAY_VALUE_RESOLVER: Record<
  CustomFieldType,
  DisplayValueResolver | null
> = {
  [CustomFieldType.Text]: null,
  [CustomFieldType.Number]: null,
  [CustomFieldType.Enum]: null,
  [CustomFieldType.MultiEnum]: null,
  [CustomFieldType.Date]: null,
  [CustomFieldType.People]: (context) =>
    formatPeopleDisplayValue(context.peopleValues),
  [CustomFieldType.Reference]: (context) =>
    formatReferenceDisplayValue(context.referenceValues),
  [CustomFieldType.ReferenceMulti]: (context) =>
    formatReferenceDisplayValue(context.referenceValues),
};

export function resolveDisplayValue(
  fieldType: CustomFieldType,
  storedDisplayValue: string | null,
  referenceValues: CustomFieldReferenceTarget[],
  peopleValues: BasicUser[]
): string | null {
  if (!resolvesDisplayValueOnRead(fieldType)) {
    return storedDisplayValue ?? null;
  }
  return (
    DISPLAY_VALUE_RESOLVER[fieldType]?.({ referenceValues, peopleValues }) ??
    null
  );
}

export function formatPeopleSortKey(
  ids: string[],
  byId: ReadonlyMap<string, BasicUser>
): string {
  return formatPeopleDisplayValue(orderRowsByIdFrom(byId, ids));
}
