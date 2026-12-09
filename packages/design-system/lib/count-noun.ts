
export type CountNoun = Readonly<{ one: string; other: string }> | string;

export function pluralize(noun: CountNoun, count: number): string {
  if (typeof noun === "string") {
    return noun;
  }
  return count === 1 ? noun.one : noun.other;
}
