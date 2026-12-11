import {
  extractText,
  type Rec,
  type RolloutAccumulator,
} from "./codex-accumulator";

export const USER_MESSAGE_ITEM_TYPE = "UserMessage";

export function recordUserMessageItem(
  acc: RolloutAccumulator,
  item: Rec
): void {
  acc.itemUserCount++;
  const key = extractText(item.content).trim();
  if (key) {
    acc.itemUserTexts.set(key, (acc.itemUserTexts.get(key) ?? 0) + 1);
  }
}
