import {
  AgentComponentKind,
  ComponentResolvedState,
} from "@repo/api/src/types/agent-component";
import type { TransactionClient } from "@repo/database";
import { describe, expect, it, vi } from "vitest";
import { POSTGRES_MAX_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";
import {
  isSkillShadowedPhantom,
  loadSkillShadowInventory,
  SKILL_SHADOW_BARE_NAME_CHUNK_SIZE,
} from "./skill-shadow";

const COMPUTE_TARGET_ID = "22222222-2222-4222-8222-222222222222";

type StoredRow = {
  componentKey: string;
  componentKind: string;
  content: string | null;
  externalComponentId: string;
  id: string;
  resolvedState: ComponentResolvedState;
};

type FindManyArgs = {
  where: {
    computeTargetId: string;
    OR: [
      { componentKey: { in: string[] } },
      { componentKey: { in: string[] } },
    ];
  };
};

function skillRow(overrides: Partial<StoredRow> & { componentKey: string }) {
  return {
    componentKind: AgentComponentKind.Skill,
    content: null,
    externalComponentId: `skill:${overrides.componentKey}`,
    id: `id-${overrides.componentKey}`,
    resolvedState: ComponentResolvedState.Resolved,
    ...overrides,
  } satisfies StoredRow;
}

function commandRow(overrides: Partial<StoredRow> & { componentKey: string }) {
  return {
    componentKind: AgentComponentKind.Command,
    content: null,
    externalComponentId: `command:${overrides.componentKey}`,
    id: `id-${overrides.componentKey}`,
    resolvedState: ComponentResolvedState.Unresolved,
    ...overrides,
  } satisfies StoredRow;
}

function matchesSlice(row: StoredRow, args: FindManyArgs): boolean {
  const [skillArm, commandArm] = args.where.OR;
  if (row.componentKind === AgentComponentKind.Command) {
    return commandArm.componentKey.in.includes(row.componentKey);
  }
  return (
    row.resolvedState === ComponentResolvedState.Resolved &&
    skillArm.componentKey.in.includes(row.componentKey)
  );
}

function makeFakeDb(
  rows: readonly StoredRow[],
  onStatement?: (statementIndex: number, store: StoredRow[]) => void
) {
  const store = [...rows];
  const calls: FindManyArgs[] = [];
  let inFlight = 0;
  let peakConcurrent = 0;
  const findMany = vi.fn(async (args: FindManyArgs) => {
    calls.push(args);
    inFlight += 1;
    peakConcurrent = Math.max(peakConcurrent, inFlight);
    await Promise.resolve();
    inFlight -= 1;
    const matched = store.filter((row) => matchesSlice(row, args));
    onStatement?.(calls.length, store);
    return matched;
  });
  return {
    calls,
    db: { agentComponent: { findMany } } as unknown as TransactionClient,
    findMany,
    peakConcurrent: () => peakConcurrent,
  };
}

function namesOfLength(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `shadow-${index}`);
}

function boundValuesInPredicate(args: FindManyArgs): number {
  const [skillArm, commandArm] = args.where.OR;
  return (
    1 +
    1 +
    skillArm.componentKey.in.length +
    1 +
    1 +
    commandArm.componentKey.in.length
  );
}

describe("loadSkillShadowInventory statement bound (ISS-8193)", () => {
  it("keeps a full slice's predicate under the bind-parameter ceiling", async () => {
    const { db, calls } = makeFakeDb([]);

    await loadSkillShadowInventory(
      db,
      COMPUTE_TARGET_ID,
      namesOfLength(SKILL_SHADOW_BARE_NAME_CHUNK_SIZE)
    );

    expect(calls).toHaveLength(1);
    expect(boundValuesInPredicate(calls[0])).toBeLessThan(
      POSTGRES_MAX_BIND_PARAMETERS
    );
  });

  it("stays bind-safe for a name set far past the bind ceiling", async () => {
    const names = namesOfLength(POSTGRES_MAX_BIND_PARAMETERS * 2);
    const { db, calls } = makeFakeDb([]);

    await loadSkillShadowInventory(db, COMPUTE_TARGET_ID, names);

    const widest = Math.max(...calls.map(boundValuesInPredicate));
    expect(widest).toBeLessThan(POSTGRES_MAX_BIND_PARAMETERS);
  });

  it("queries every name exactly once across the slices", async () => {
    const names = namesOfLength(SKILL_SHADOW_BARE_NAME_CHUNK_SIZE * 2 + 1);
    const { db, calls } = makeFakeDb([]);

    await loadSkillShadowInventory(db, COMPUTE_TARGET_ID, names);

    const queried = calls.flatMap((args) => args.where.OR[0].componentKey.in);
    expect(queried).toHaveLength(names.length);
    expect(new Set(queried)).toEqual(new Set(names));
    expect(calls.every((args) => args.where.computeTargetId)).toBe(true);
  });

  it("derives the command slash keys from the same slice as the skill names", async () => {
    const names = namesOfLength(SKILL_SHADOW_BARE_NAME_CHUNK_SIZE * 2 + 1);
    const { db, calls } = makeFakeDb([]);

    await loadSkillShadowInventory(db, COMPUTE_TARGET_ID, names);

    for (const args of calls) {
      const [skillArm, commandArm] = args.where.OR;
      expect(commandArm.componentKey.in).toEqual(
        skillArm.componentKey.in.map((name) => `/${name}`)
      );
    }
  });

  it("merges every slice's rows into one inventory", async () => {
    const names = namesOfLength(SKILL_SHADOW_BARE_NAME_CHUNK_SIZE * 2 + 1);
    const firstSliceName = names[0];
    const lastSliceName = names.at(-1) as string;
    const middleSliceName = names[SKILL_SHADOW_BARE_NAME_CHUNK_SIZE];
    const { db } = makeFakeDb([
      skillRow({ componentKey: firstSliceName }),
      skillRow({ componentKey: middleSliceName }),
      skillRow({ componentKey: lastSliceName }),
      commandRow({
        componentKey: `/${lastSliceName}`,
        resolvedState: ComponentResolvedState.Resolved,
      }),
      commandRow({
        componentKey: `/${middleSliceName}`,
        content: "  # real  ",
      }),
    ]);

    const inventory = await loadSkillShadowInventory(
      db,
      COMPUTE_TARGET_ID,
      names
    );

    expect([...inventory.resolvedSkills.keys()].sort()).toEqual(
      [firstSliceName, middleSliceName, lastSliceName].sort()
    );
    expect(inventory.resolvedCommandKeys).toEqual(
      new Set([`/${lastSliceName}`])
    );
    expect(inventory.definedCommandKeys).toEqual(
      new Set([`/${middleSliceName}`])
    );
    expect(inventory.evidence.vouchedCommandKeys).toEqual(
      new Set([`/${lastSliceName}`, `/${middleSliceName}`])
    );
  });

  it("keeps the lowest-id tie-break for a skill installed at two scopes", async () => {
    const names = namesOfLength(SKILL_SHADOW_BARE_NAME_CHUNK_SIZE + 3);
    const duplicated = names.at(-1) as string;
    const { db } = makeFakeDb([
      skillRow({
        componentKey: duplicated,
        externalComponentId: "skill:high",
        id: "id-b-higher",
      }),
      skillRow({
        componentKey: duplicated,
        externalComponentId: "skill:low",
        id: "id-a-lower",
      }),
    ]);

    const inventory = await loadSkillShadowInventory(
      db,
      COMPUTE_TARGET_ID,
      names
    );

    expect(inventory.resolvedSkills.get(duplicated)).toEqual({
      externalComponentId: "skill:low",
      id: "id-a-lower",
    });
  });

  it("runs the slices sequentially inside the caller's transaction", async () => {
    const names = namesOfLength(SKILL_SHADOW_BARE_NAME_CHUNK_SIZE * 3);
    const { db, calls, peakConcurrent } = makeFakeDb([]);

    await loadSkillShadowInventory(db, COMPUTE_TARGET_ID, names);

    expect(calls.length).toBeGreaterThan(1);
    expect(peakConcurrent()).toBe(1);
  });

  it("never tears a name's skill and command evidence across a mid-loop commit", async () => {
    const names = namesOfLength(SKILL_SHADOW_BARE_NAME_CHUNK_SIZE * 2 + 1);
    const seeded = [names[0], names.at(-1) as string];
    const installed = seeded.flatMap((name) => [
      skillRow({ componentKey: name }),
      commandRow({
        componentKey: `/${name}`,
        resolvedState: ComponentResolvedState.Resolved,
      }),
    ]);
    const { db, calls } = makeFakeDb(installed, (statementIndex, store) => {
      if (statementIndex === 1) {
        store.length = 0;
      }
    });

    const inventory = await loadSkillShadowInventory(
      db,
      COMPUTE_TARGET_ID,
      names
    );

    expect(calls.length).toBeGreaterThan(1);
    for (const name of seeded) {
      const sawSkill = inventory.evidence.resolvedSkillNames.has(name);
      const sawCommand = inventory.evidence.vouchedCommandKeys.has(`/${name}`);
      expect(sawSkill).toBe(sawCommand);
      expect(isSkillShadowedPhantom(inventory, name, `/${name}`)).toBe(false);
    }
    expect(inventory.evidence.resolvedSkillNames.has(seeded[0])).toBe(true);
    expect(inventory.evidence.resolvedSkillNames.has(seeded[1])).toBe(false);
  });

  it("bounds by DISTINCT names, so repeats cost no extra statement", async () => {
    const distinct = namesOfLength(SKILL_SHADOW_BARE_NAME_CHUNK_SIZE);
    const { db, calls } = makeFakeDb([]);

    await loadSkillShadowInventory(db, COMPUTE_TARGET_ID, [
      ...distinct,
      ...distinct,
    ]);

    expect(calls).toHaveLength(1);
    expect(calls[0].where.OR[0].componentKey.in).toHaveLength(distinct.length);
  });

  it("issues no query for an empty name list", async () => {
    const { db, findMany } = makeFakeDb([]);

    const inventory = await loadSkillShadowInventory(db, COMPUTE_TARGET_ID, []);

    expect(findMany).not.toHaveBeenCalled();
    expect(inventory.resolvedSkills.size).toBe(0);
    expect(inventory.evidence.vouchedCommandKeys.size).toBe(0);
  });

  it("propagates a rejecting slice instead of returning a partial inventory", async () => {
    const names = namesOfLength(SKILL_SHADOW_BARE_NAME_CHUNK_SIZE * 2);
    const { db, findMany } = makeFakeDb([]);
    findMany.mockRejectedValueOnce(new Error("statement refused"));

    await expect(
      loadSkillShadowInventory(db, COMPUTE_TARGET_ID, names)
    ).rejects.toThrow("statement refused");
  });
});
