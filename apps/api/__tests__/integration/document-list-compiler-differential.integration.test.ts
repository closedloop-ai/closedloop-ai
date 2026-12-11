import {
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import { CustomFieldSortDirection } from "@repo/api/src/types/custom-field-list-query";
import { keys } from "@repo/database/keys";
import { beforeAll, describe, expect, it } from "vitest";
import {
  DIFFERENTIAL_SEED,
  seedCorpus,
  seededRandom,
  walkKeyset,
  walkOffset,
} from "@/__tests__/support/documents/document-list-differential.test-db";
import {
  type Corpus,
  type LegacyCombination,
  randomCombination,
} from "@/__tests__/support/documents/document-list-differential.test-fixtures";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const COMBINATIONS = 500;
const BATCHES = 10;

describeIfDb("document list compiler differential (ISS-13034 T-1.12)", () => {
  let corpus: Corpus;

  beforeAll(async () => {
    corpus = await seedCorpus();
  });

  it.each(Array.from({ length: BATCHES }, (_, batch) => batch))(
    "serves one order and total on the offset arms and the keyset read (batch %i)",
    async (batch) => {
      const random = seededRandom(DIFFERENTIAL_SEED + batch);
      for (let index = 0; index < COMBINATIONS / BATCHES; index++) {
        const combination = randomCombination(random, corpus);
        const offset = await walkOffset(corpus, combination, random);
        const keyset = await walkKeyset(corpus, combination, random);
        expect(
          {
            windows: offset.ids,
            keyset: keyset.ids,
            total: offset.total,
            keysetTotal: keyset.total,
          },
          `batch ${batch} combination ${index}: ${JSON.stringify(combination)}`
        ).toEqual({
          windows: offset.unbounded,
          keyset: offset.unbounded,
          total: offset.unbounded.length,
          keysetTotal: offset.unbounded.length,
        });
      }
    }
  );

  it("lists empty slugs last under a descending slug sort (EMPTY-LAST)", async () => {
    const offset = await walkOffset(
      corpus,
      {
        options: {
          sort: {
            key: AssignedTreeSortKey.Slug,
            direction: AssignedTreeSortDirection.Desc,
          },
        },
        customField: {},
      },
      seededRandom(DIFFERENTIAL_SEED)
    );
    const empties = offset.unbounded.filter((id) => corpus.emptySlug.has(id));

    expect(empties.length).toBeGreaterThan(0);
    expect(offset.unbounded.slice(-empties.length)).toEqual(empties);
  });

  it("orders a custom TEXT sort under und-x-icu (ICU-TEXT)", async () => {
    const random = seededRandom(DIFFERENTIAL_SEED);
    const unsorted = await walkOffset(
      corpus,
      { options: {}, customField: {} },
      random
    );
    const combination: LegacyCombination = {
      options: {},
      customField: {
        customFieldSortId: corpus.textFieldId,
        customFieldSortDir: CustomFieldSortDirection.Asc,
      },
    };
    const offset = await walkOffset(corpus, combination, random);
    const keyset = await walkKeyset(corpus, combination, random);
    const expected = sortByIcuText(corpus, combination, unsorted.unbounded);

    expect(expected.map((id) => corpus.textSortValue.get(id))).toContain(
      "re-do"
    );
    expect({ offset: offset.unbounded, keyset: keyset.ids }).toEqual({
      offset: expected,
      keyset: expected,
    });
  });
});

const ICU_ROOT = new Intl.Collator("und");

function sortByIcuText(
  corpus: Corpus,
  combination: LegacyCombination,
  ids: string[]
): string[] {
  const sign =
    combination.customField.customFieldSortDir === CustomFieldSortDirection.Desc
      ? -1
      : 1;
  const value = (id: string) => corpus.textSortValue.get(id) ?? null;
  return [...ids].sort((left, right) => {
    const a = value(left);
    const b = value(right);
    if (a === null || b === null) {
      return Number(a === null) - Number(b === null);
    }
    return sign * compareIcu(a.normalize("NFC"), b.normalize("NFC"));
  });
}

function compareIcu(a: string, b: string): number {
  const collated = ICU_ROOT.compare(a, b);
  if (collated !== 0) {
    return collated;
  }
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}
