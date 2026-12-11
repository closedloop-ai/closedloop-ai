const WHOLE_URL = /^[A-Za-z][A-Za-z\d+.-]*:\S*$/;
const EMBEDDED_URL =
  /[A-Za-z][A-Za-z\d+.-]{0,31}:\/\/[^\s"'<>`?#]*(?:[?#]\S*)?/g;
const USERINFO = /^((?:[A-Za-z][A-Za-z\d+.-]*:)+\/\/)[^/?#\\]*@/;
const KEPT_QUERY_PARAM = /^v=[\dA-Fa-f]{1,16}$/;

export function redactUrl(value: string): string {
  let rest = value;
  const hash = rest.indexOf("#");
  if (hash !== -1) {
    rest = rest.slice(0, hash);
  }
  let query = "";
  const question = rest.indexOf("?");
  if (question !== -1) {
    query = rest
      .slice(question + 1)
      .split("&")
      .filter((param) => KEPT_QUERY_PARAM.test(param))
      .join("&");
    rest = rest.slice(0, question);
  }
  rest = rest.replace(USERINFO, "$1");
  return query === "" ? rest : `${rest}?${query}`;
}

export function redactString(value: string): string {
  const whole = WHOLE_URL.test(value) ? redactUrl(value) : value;
  return whole.replace(EMBEDDED_URL, (url) => redactUrl(url));
}

type WalkState = { changed: boolean };

export function redactJson(value: unknown): {
  value: unknown;
  changed: boolean;
} {
  const state: WalkState = { changed: false };
  const redacted = walk(value, state);
  return { value: redacted, changed: state.changed };
}

function walk(value: unknown, state: WalkState): unknown {
  if (typeof value === "string") {
    return walkString(value, state);
  }
  if (Array.isArray(value)) {
    return value.map((item) => walk(item, state));
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        walkString(key, state),
        walk(item, state),
      ])
    );
  }
  return value;
}

function walkString(value: string, state: WalkState): string {
  const out = redactString(value);
  if (out !== value) {
    state.changed = true;
  }
  return out;
}

export type RedactedFile = {
  bytes: Buffer | null;
  droppedLines: number;
};

export function redactKeptFile(source: Buffer, lines: boolean): RedactedFile {
  const text = source.toString("utf8");
  if (!lines) {
    const parsed = parseJson(text);
    if (parsed === undefined) {
      return { bytes: null, droppedLines: 0 };
    }
    const { value, changed } = redactJson(parsed.value);
    if (!changed) {
      return { bytes: source, droppedLines: 0 };
    }
    const newline = text.endsWith("\n") ? "\n" : "";
    return {
      bytes: Buffer.from(`${JSON.stringify(value)}${newline}`, "utf8"),
      droppedLines: 0,
    };
  }
  let changed = false;
  let droppedLines = 0;
  const out: string[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") {
      out.push(line);
      continue;
    }
    const parsed = parseJson(line);
    if (parsed === undefined) {
      droppedLines += 1;
      continue;
    }
    const redacted = redactJson(parsed.value);
    if (redacted.changed) {
      changed = true;
      out.push(JSON.stringify(redacted.value));
    } else {
      out.push(line);
    }
  }
  if (!changed && droppedLines === 0) {
    return { bytes: source, droppedLines: 0 };
  }
  return { bytes: Buffer.from(out.join("\n"), "utf8"), droppedLines };
}

function parseJson(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}
