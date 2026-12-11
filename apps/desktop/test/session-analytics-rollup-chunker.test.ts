import assert from "node:assert/strict";
import { test } from "vitest";
import { packIdsByMetadataBudget } from "../src/main/database/session-analytics-chunking.js";

function flat(chunks: string[][]): string[] {
  return chunks.flat();
}

test("every id appears exactly once, order preserved (no drop, no dup)", () => {
  const idBytes = Array.from({ length: 137 }, (_, i) => ({
    id: `s${i}`,
    bytes: (i % 7) * 100_000,
  }));
  const chunks = packIdsByMetadataBudget(idBytes, 1_000_000, 25);
  const out = flat(chunks);
  assert.equal(out.length, 137);
  assert.deepEqual(
    out,
    idBytes.map((x) => x.id)
  );
  assert.equal(new Set(out).size, 137);
});

test("count cap bounds chunk length", () => {
  const idBytes = Array.from({ length: 60 }, (_, i) => ({
    id: `s${i}`,
    bytes: 1,
  }));
  const chunks = packIdsByMetadataBudget(idBytes, 10_000_000, 25);
  assert.ok(chunks.every((c) => c.length <= 25));
  assert.equal(flat(chunks).length, 60);
  assert.deepEqual(
    chunks.map((c) => c.length),
    [25, 25, 10]
  );
});

test("byte budget flushes before exceeding maxBytes", () => {
  const four = 4 * 1024 * 1024;
  const idBytes = Array.from({ length: 5 }, (_, i) => ({
    id: `s${i}`,
    bytes: four,
  }));
  const chunks = packIdsByMetadataBudget(idBytes, 8 * 1024 * 1024, 25);
  assert.deepEqual(
    chunks.map((c) => c.length),
    [2, 2, 1]
  );
});

test("a single oversized session forms its own chunk", () => {
  const idBytes = [
    { id: "small-a", bytes: 100 },
    { id: "huge", bytes: 50 * 1024 * 1024 },
    { id: "small-b", bytes: 100 },
  ];
  const chunks = packIdsByMetadataBudget(idBytes, 8 * 1024 * 1024, 25);
  assert.deepEqual(chunks, [["small-a"], ["huge"], ["small-b"]]);
});

test("empty input yields no chunks; caps floor at 1", () => {
  assert.deepEqual(packIdsByMetadataBudget([], 8 * 1024 * 1024, 25), []);
  const idBytes = [
    { id: "a", bytes: 5 },
    { id: "b", bytes: 5 },
  ];
  const chunks = packIdsByMetadataBudget(idBytes, 0, 0);
  assert.deepEqual(flat(chunks), ["a", "b"]);
  assert.ok(chunks.every((c) => c.length === 1));
});
