import {
  BatchItemAppliedOutcome,
  batchItemApplied,
  batchItemAppliedWithOutcome,
} from "@repo/api/src/types/batch-mutation-result";
import type { TransactionClient } from "@repo/database";
import { describe, expect, it, vi } from "vitest";
import { batchSetArtifactFavorites } from "@/app/artifacts/favorites-batch-service";

const ALREADY = "11111111-1111-4111-8111-111111111111";
const MOVED = "22222222-2222-4222-8222-222222222222";

function fakeTx(): TransactionClient {
  const tx = {
    $queryRaw: vi.fn(async () => [{ id: ALREADY }, { id: MOVED }]),
    favoriteArtifact: {
      findMany: vi.fn(async () => [{ artifactId: ALREADY }]),
      createMany: vi.fn(async () => ({ count: 1 })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
  };
  return tx as never;
}

describe("batchSetArtifactFavorites applied outcomes (#10063)", () => {
  it("marks a row that already held the requested state unchanged when the write is recorded", async () => {
    const results = await batchSetArtifactFavorites(
      fakeTx(),
      [ALREADY, MOVED],
      "user-1",
      "org-1",
      true,
      async () => undefined
    );

    expect([...results.values()]).toEqual([
      batchItemAppliedWithOutcome(ALREADY, BatchItemAppliedOutcome.Unchanged),
      batchItemApplied(MOVED),
    ]);
  });

  it("reports plain applied results when no write is recorded, since no pre-state was read", async () => {
    const results = await batchSetArtifactFavorites(
      fakeTx(),
      [ALREADY, MOVED],
      "user-1",
      "org-1",
      true
    );

    expect([...results.values()]).toEqual([
      batchItemApplied(ALREADY),
      batchItemApplied(MOVED),
    ]);
  });
});
