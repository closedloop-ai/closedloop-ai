import { type CountNoun, pluralize } from "@repo/design-system/lib/count-noun";

export const BULK_TAG_ACTION_ID = "bulk-tag";
export const BULK_TAG_ACTION_LABEL = "Add Tag";
export const BULK_REMOVE_TAG_ACTION_ID = "bulk-remove-tag";
export const BULK_REMOVE_TAG_ACTION_LABEL = "Remove Tag";
export const BULK_TAG_EMPTY_LABEL = "No tags available";

const DEFAULT_TAG_NOUN: CountNoun = { one: "item", other: "items" };

export function appliedTagMessage(
  tagName: string,
  count: number,
  noun: CountNoun = DEFAULT_TAG_NOUN
): string {
  return `Applied "${tagName}" to ${count} ${pluralize(noun, count)}`;
}

export function removedTagMessage(
  tagName: string,
  count: number,
  noun: CountNoun = DEFAULT_TAG_NOUN
): string {
  return `Removed "${tagName}" from ${count} ${pluralize(noun, count)}`;
}

export function appliedTagPartialMessage(
  tagName: string,
  applied: number,
  failed: number,
  noun: CountNoun = DEFAULT_TAG_NOUN
): string {
  const total = applied + failed;
  return `Applied "${tagName}" to ${applied} of ${total} ${pluralize(noun, total)}. ${failed} failed.`;
}

export function removedTagPartialMessage(
  tagName: string,
  applied: number,
  failed: number,
  noun: CountNoun = DEFAULT_TAG_NOUN
): string {
  const total = applied + failed;
  return `Removed "${tagName}" from ${applied} of ${total} ${pluralize(noun, total)}. ${failed} failed.`;
}

export const TAG_SEARCH_LABEL = "Search tags";
export const TAG_SEARCH_PLACEHOLDER = "Search tags...";
export const TAG_SEARCH_EMPTY_LABEL = "No tags found";
