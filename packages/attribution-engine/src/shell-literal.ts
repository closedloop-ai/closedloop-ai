export type LiteralWord = { value: string; redirects: boolean };

export function shellLiterals(value: string): LiteralWord[] | undefined {
  const words: LiteralWord[] = [];
  let end = 0;
  let adjacent = false;
  for (const match of value.matchAll(literalToken)) {
    end = (match.index ?? end) + match[0].length;
    const word = match.groups?.word;
    if (word !== undefined) {
      if (adjacent) {
        return;
      }
      words.push({ value: word, redirects: false });
    } else if (match.groups?.redirect) {
      if (adjacent && numeric.test(words.at(-1)?.value ?? "")) {
        return;
      }
      words.push({ value: ">", redirects: true });
    }
    adjacent = word !== undefined;
  }
  return end === value.length ? words : undefined;
}

export function withoutLiteralInput(command: string): string {
  const match = literalInput.exec(command);
  const end = match?.groups?.end;
  if (!end) {
    return command;
  }
  const tail = command.slice(match[0].length).split(lines);
  return tail.indexOf(end) === tail.length - 1
    ? (match.groups?.head ?? command)
    : command;
}

const literalInput =
  /^(?<head>[^\r\n]+?)[ \t]+<<'(?<end>[A-Za-z_]\w*)'[ \t]*\r?\n/;
const lines = /\r?\n/;
const numeric = /^\d+$/;
const literalToken =
  /[ \t]+|(?<redirect>>)|(?<word>[^\s'";|&<>\\$\x60()*?[\]{}~!#]+|'[^']*'|"[^"\\$\x60]*")/gy;
