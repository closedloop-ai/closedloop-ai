import { describe, expect, it } from "vitest";
import { readInlineImageAwareRequestText } from "./inline-image-request-body";

function streamingRequest(text: string, chunkSize = 8): Request {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + chunkSize));
      offset += chunkSize;
    },
  });
  return { body: stream } as unknown as Request;
}

const read = (text: string, maxBytes: number, chunkSize?: number) =>
  readInlineImageAwareRequestText(streamingRequest(text, chunkSize), maxBytes);

describe("readInlineImageAwareRequestText — escaped key characters", () => {
  it("scans past every single-character JSON escape in a key name without corrupting scanner state", async () => {
    const escapes = ['"', "\\", "/", "b", "f", "n", "r", "t"];
    const escapedKey = `k${escapes.map((c) => `\\${c}`).join("")}z`;
    const body = `{"${escapedKey}":1,"inlineImages":[{"d":"${"z".repeat(5000)}"}]}`;

    const result = await read(body, 100);

    expect(result.ok).toBe(false);
    expect(result.requestBodyBytes).toBeGreaterThan(100);
  });

  it("resolves a lowercase-letter hex digit inside a \\u escape", async () => {
    const body = `{"in\\u006cineImages":[{"d":"${"z".repeat(5000)}"}]}`;

    const result = await read(body, 100);

    expect(result.ok).toBe(false);
  });

  it("does not crash or corrupt scanner state on an unrecognized escape in a key name", async () => {
    const body = `{"a\\qz":1,"inlineImages":[{"d":"${"z".repeat(5000)}"}]}`;

    const result = await read(body, 100);

    expect(result.ok).toBe(false);
  });
});

describe("readInlineImageAwareRequestText — whitespace and separator tolerance", () => {
  it("tolerates whitespace between a key's closing quote and its colon", async () => {
    const body = `{"inlineImages" :[{"d":"${"z".repeat(5000)}"}]}`;

    const result = await read(body, 100);

    expect(result.ok).toBe(false);
  });

  it("tolerates whitespace between the colon and the array's opening bracket", async () => {
    const body = `{"inlineImages":   [{"d":"${"z".repeat(5000)}"}]}`;

    const result = await read(body, 100);

    expect(result.ok).toBe(false);
  });

  it("tolerates whitespace between the array's opening bracket and its first element", async () => {
    const body = `{"inlineImages":[ {"d":"${"z".repeat(5000)}"}]}`;

    const result = await read(body, 100);

    expect(result.ok).toBe(false);
  });

  it("does not cap a body whose inlineImages array is genuinely empty despite whitespace before the bracket", async () => {
    const body = `{"inlineImages":   [],"content":"${"a".repeat(5000)}"}`;

    const result = await read(body, 100);

    expect(result.ok).toBe(true);
  });

  it("does not cap a body whose inlineImages array is empty but has whitespace inside the brackets", async () => {
    const body = `{"inlineImages":[   ],"content":"${"a".repeat(5000)}"}`;

    const result = await read(body, 100);

    expect(result.ok).toBe(true);
  });

  it("never treats a stray non-colon character as the key/value separator", async () => {
    const body = `{"inlineImages"?[{"d":"${"z".repeat(5000)}"}]}`;

    const result = await read(body, 100);

    expect(result.ok).toBe(true);
  });
});

describe("readInlineImageAwareRequestText — non-array inlineImages value", () => {
  it("caps a body whose top-level inlineImages value is not an array", async () => {
    const body = `{"inlineImages":"not-an-array","content":"${"a".repeat(5000)}"}`;

    const result = await read(body, 100);

    expect(result.ok).toBe(false);
  });
});

describe("readInlineImageAwareRequestText — decoder flush at stream end", () => {
  it("still returns the trailing character produced by flushing a split multi-byte sequence", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([0xc2]));
        controller.close();
      },
    });

    const result = await readInlineImageAwareRequestText(
      { body: stream } as unknown as Request,
      10_000
    );

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.length).toBeGreaterThan(0);
    expect(result.requestBodyBytes).toBe(1);
  });
});
