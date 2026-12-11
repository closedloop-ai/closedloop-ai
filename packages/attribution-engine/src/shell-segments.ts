import { stablePath, unquote } from "./evidence-terms.ts";
import { uncompressedWords } from "./output-compressor.ts";

export type ShellSegment = {
  cwd?: string;
  words: readonly string[];
  before?: string;
  compressed?: true;
};

export function shellSegments(text: string, cwd?: string): ShellSegment[] {
  const segments: ShellSegment[] = [];
  const home = homeDirectory.exec(cwd ?? "")?.[0];
  let directory = cwd;
  let before: string | undefined;
  let words: string[] = [];
  const scopes: (string | undefined)[] = [];

  function finish(): void {
    if (words[0] === "cd") {
      directory =
        words.length === 2
          ? shellDirectory(words[1], directory, home)
          : undefined;
    }
    const plain = uncompressedWords(words);
    if (plain) {
      segments.push({ cwd: directory, words: plain, before, compressed: true });
    } else if (words.length) {
      segments.push({ cwd: directory, words, before });
    }
    words = [];
  }

  for (const token of commandTokens(text)) {
    if (splitToken.test(token)) {
      const previous = directory;
      finish();
      if (token.endsWith("(")) {
        scopes.push(directory);
      } else if (token === ")") {
        directory = scopes.pop();
      } else if (
        (token === "||" || token === "|") &&
        segments.at(-1)?.words[0] === "cd"
      ) {
        directory = token === "|" ? previous : undefined;
      }
      before = token;
    } else {
      words.push(unquote(token));
    }
  }
  finish();
  return segments;
}

function* commandTokens(text: string): Generator<string> {
  const scanner = new RegExp(shellToken);
  const heredocs: string[] = [];
  for (let match = scanner.exec(text); match; match = scanner.exec(text)) {
    const [token] = match;
    const delimiter = hereMarker.exec(token)?.[1];
    if (delimiter) {
      heredocs.push(unquote(delimiter));
    } else if (token.startsWith("#")) {
      const end = nextLine(text, scanner.lastIndex);
      scanner.lastIndex = text[end - 1] === "\n" ? end - 1 : end;
    } else {
      yield token;
      if (token === "\n" && heredocs.length) {
        scanner.lastIndex = afterHeredocs(text, scanner.lastIndex, heredocs);
        heredocs.length = 0;
      }
    }
  }
}

function afterHeredocs(
  text: string,
  offset: number,
  delimiters: readonly string[]
): number {
  let cursor = offset;
  for (const delimiter of delimiters) {
    while (cursor < text.length) {
      const end = nextLine(text, cursor);
      const line = text.slice(cursor, end).trim();
      cursor = end;
      if (line === delimiter) {
        break;
      }
    }
  }
  return cursor;
}

function nextLine(text: string, offset: number): number {
  const next = text.indexOf("\n", offset);
  return next < 0 ? text.length : next + 1;
}

export function shellDirectory(
  path: string | undefined,
  cwd?: string,
  home = homeDirectory.exec(cwd ?? "")?.[0]
): string | undefined {
  if (!path || dynamicPath.test(path)) {
    return;
  }
  if (path.startsWith("~/")) {
    return home ? stablePath(path.slice(2), home) : undefined;
  }
  return stablePath(path, cwd);
}

const shellToken =
  /(?:\w+=)?\$\(|<<-?['"]?[A-Za-z_]\w*['"]?|\d*>&\d+|&&|\|\||[;\n&|()]|(?:'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^\s'"\\;&|()])+/g;
const splitToken = /^(?:[;\n&|()]|&&|\|\||(?:\w+=)?\$\()$/;
const hereMarker = /^<<-?(.+)$/;
const dynamicPath = /[$`*?[\]{}\\]/;
const homeDirectory = /^\/(?:Users|home)\/[^/]+(?=\/|$)/;
