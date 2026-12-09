export type ExactJson =
  | null
  | boolean
  | string
  | { kind: "number"; decimal: string }
  | { kind: "array"; items: ExactJson[] }
  | { kind: "object"; entries: Map<string, ExactJson> };

const NUMBER_TOKEN = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const STRING_TOKEN = /"(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
const WHITESPACE = /[ \n\r\t]*/y;
const TRAILING_ZEROES = /0+$/;
const UNICODE_SURROGATE = /[\uD800-\uDFFF]/u;
const encoder = new TextEncoder();
const jsonScalar = {
  True: true,
  False: false,
  Null: null,
} as const;

export function parseExactJson(bytes: Uint8Array): ExactJson {
  const reader = new JsonReader(
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
  );
  const parsedJsonValue = reader.value();
  reader.skipWhitespace();
  if (!reader.done()) {
    throw new SyntaxError("Trailing JSON input");
  }
  return parsedJsonValue;
}

function canonicalDecimal(value: string): string {
  const negative = value.startsWith("-");
  const [decimal = "", exponent = "0"] = value
    .slice(Number(negative))
    .toLowerCase()
    .split("e");
  const [whole = "", fraction = ""] = decimal.split(".");
  const digits = BigInt(whole + fraction).toString();
  if (digits === "0") {
    return digits;
  }
  const coefficient = digits.replace(TRAILING_ZEROES, "");
  const power =
    BigInt(exponent) +
    BigInt(digits.length - coefficient.length - fraction.length);
  return `${negative ? "-" : ""}${coefficient}e${power}`;
}

export function compareUtf8(left: string, right: string): number {
  const a = encoder.encode(left);
  const rightUtf8 = encoder.encode(right);
  for (let index = 0; index < Math.min(a.length, rightUtf8.length); index++) {
    const difference = (a[index] ?? 0) - (rightUtf8[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return a.length - rightUtf8.length;
}

export function canonicalJson(value: ExactJson): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  switch (value.kind) {
    case "number":
      return value.decimal;
    case "array":
      return `[${value.items.map(canonicalJson).join(",")}]`;
    case "object":
      return `{${Array.from(value.entries)
        .sort(([a], [b]) => compareUtf8(a, b))
        .map(
          ([name, field]) => `${JSON.stringify(name)}:${canonicalJson(field)}`
        )
        .join(",")}}`;
    default: {
      const unreachable: never = value;
      return unreachable;
    }
  }
}

export function inspectJson(value: ExactJson): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  switch (value.kind) {
    case "number": {
      const number = Number(value.decimal);
      if (
        Number.isInteger(number) &&
        canonicalDecimal(String(number)) !== value.decimal
      ) {
        return value;
      }
      return number;
    }
    case "array":
      return value.items.map(inspectJson);
    case "object":
      return Object.fromEntries(
        Array.from(value.entries, ([name, field]) => [name, inspectJson(field)])
      );
    default: {
      const unreachable: never = value;
      return unreachable;
    }
  }
}

export function jsonFrame(value: ExactJson): Uint8Array<ArrayBuffer> {
  const bytes = encoder.encode(canonicalJson(value));
  const framed = new Uint8Array(bytes.length + 8);
  new DataView(framed.buffer).setBigUint64(0, BigInt(bytes.length));
  framed.set(bytes, 8);
  return framed;
}

class JsonReader {
  private offset = 0;
  private readonly source: string;
  private readonly whitespace = new RegExp(WHITESPACE);
  private readonly number = new RegExp(NUMBER_TOKEN);
  private readonly quoted = new RegExp(STRING_TOKEN);

  constructor(source: string) {
    this.source = source;
  }

  done(): boolean {
    return this.offset === this.source.length;
  }

  skipWhitespace(): void {
    this.match(this.whitespace);
  }

  value(): ExactJson {
    this.skipWhitespace();
    switch (this.source[this.offset]) {
      case "{":
        return { kind: "object", entries: this.object() };
      case "[":
        return { kind: "array", items: this.array() };
      case '"':
        return this.string();
      case "t":
        this.require("true");
        return jsonScalar.True;
      case "f":
        this.require("false");
        return jsonScalar.False;
      case "n":
        this.require("null");
        return jsonScalar.Null;
      default: {
        const matchedJsonToken = this.match(this.number);
        if (matchedJsonToken === undefined) {
          throw new SyntaxError("Expected JSON value");
        }
        return { kind: "number", decimal: canonicalDecimal(matchedJsonToken) };
      }
    }
  }

  private match(pattern: RegExp): string | undefined {
    pattern.lastIndex = this.offset;
    const matchedPattern = pattern.exec(this.source);
    if (matchedPattern) {
      this.offset = pattern.lastIndex;
    }
    return matchedPattern?.[0];
  }

  private consume(value: string): boolean {
    if (this.source.startsWith(value, this.offset)) {
      this.offset += value.length;
      return true;
    }
    return false;
  }

  private require(value: string): void {
    if (!this.consume(value)) {
      throw new SyntaxError("Invalid JSON token");
    }
  }

  private string(): string {
    const matchedJsonToken = this.match(this.quoted);
    if (matchedJsonToken === undefined) {
      throw new SyntaxError("Invalid JSON string");
    }
    const parsedJsonValue = String(JSON.parse(matchedJsonToken));
    if (UNICODE_SURROGATE.test(parsedJsonValue)) {
      throw new SyntaxError("Unpaired Unicode surrogate");
    }
    return parsedJsonValue;
  }

  private object(): Map<string, ExactJson> {
    this.require("{");
    const fields = new Map<string, ExactJson>();
    this.skipWhitespace();
    if (this.consume("}")) {
      return fields;
    }
    do {
      this.skipWhitespace();
      const memberName = this.string();
      if (fields.has(memberName)) {
        throw new SyntaxError("Duplicate JSON key");
      }
      this.skipWhitespace();
      this.require(":");
      fields.set(memberName, this.value());
      this.skipWhitespace();
    } while (this.consume(","));
    this.require("}");
    return fields;
  }

  private array(): ExactJson[] {
    this.require("[");
    const items: ExactJson[] = [];
    this.skipWhitespace();
    if (this.consume("]")) {
      return items;
    }
    do {
      items.push(this.value());
      this.skipWhitespace();
    } while (this.consume(","));
    this.require("]");
    return items;
  }
}
