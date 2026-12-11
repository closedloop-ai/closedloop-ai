import { describe, expect, it } from "vitest";
import { genericArtifacts } from "../../fixtures";
import {
  ARTIFACT_GROUP_NO_VALUE,
  artifactGroupDefinitions,
  orderOwnerGroupDefinitions,
} from "../artifact-list-grouping";

describe("ISS-13115 Owner group order", () => {
  it("AC-1 AC-5 AC-12 orders owners A-Z by display name with Unassigned last", () => {
    expect(ownerLabels(OWNER_ROWS)).toEqual(EXPECTED_OWNER_LABELS);
  });

  it("AC-4 puts an owner whose name sorts after Unassigned before it, and never orders by id", () => {
    const definitions = artifactGroupDefinitions(
      "owner",
      undefined,
      false,
      OWNER_ROWS
    );
    expect(definitions.at(-2)).toEqual({ key: "u-01", label: "Zara Quinn" });
    expect(definitions.at(-1)).toEqual({
      key: ARTIFACT_GROUP_NO_VALUE,
      label: "Unassigned",
    });
    const ownerKeys = definitions
      .map((definition) => definition.key)
      .filter((key) => key !== ARTIFACT_GROUP_NO_VALUE);
    expect(ownerKeys).not.toEqual(
      [...ownerKeys].sort((left, right) => left.localeCompare(right))
    );
  });

  it("AC-2 gives the same order for any row order of the same result set", () => {
    const reversed = [...OWNER_ROWS].reverse();
    const rotated = [...OWNER_ROWS.slice(5), ...OWNER_ROWS.slice(0, 5)];
    expect(ownerLabels(reversed)).toEqual(EXPECTED_OWNER_LABELS);
    expect(ownerLabels(rotated)).toEqual(EXPECTED_OWNER_LABELS);
  });

  it("AC-2 breaks a case-variant tie on the exact name, then an equal-name tie on the key", () => {
    const tied = [
      { key: "id-b", label: "Sam Lee" },
      { key: "id-0", label: "sam lee" },
      { key: "id-a", label: "Sam Lee" },
    ];
    const expected = [
      { key: "id-a", label: "Sam Lee" },
      { key: "id-b", label: "Sam Lee" },
      { key: "id-0", label: "sam lee" },
    ];
    expect(orderOwnerGroupDefinitions(tied)).toEqual(expected);
    expect(orderOwnerGroupDefinitions([...tied].reverse())).toEqual(expected);
  });

  it("AC-4 keeps owners with no known name in their given order after named ones", () => {
    const named = new Set(["n-1", "n-2"]);
    expect(
      orderOwnerGroupDefinitions(
        [
          { key: ARTIFACT_GROUP_NO_VALUE, label: "Unassigned" },
          { key: "f-9", label: "f-9" },
          { key: "n-2", label: "Bea" },
          { key: "a-1", label: "a-1" },
          { key: "n-1", label: "Cy" },
        ],
        (definition) => named.has(definition.key)
      ).map((definition) => definition.key)
    ).toEqual(["n-2", "n-1", "f-9", "a-1", ARTIFACT_GROUP_NO_VALUE]);
  });

  it("AC-12 labels each owner with its first row's name, as its group header does", () => {
    const first = { ...genericArtifacts[0]!, ownerId: "u-1", owner: "Ada" };
    const renamed = { ...first, id: "second", owner: "Ada Renamed" };
    expect(
      artifactGroupDefinitions("owner", undefined, false, [first, renamed])[0]
    ).toEqual({ key: "u-1", label: "Ada" });
  });
});

const OWNER_FIXTURE: readonly [string | null, string][] = [
  ["u-09", "Saffi Hingorani"],
  ["u-01", "Zara Quinn"],
  ["u-02", "Kerensa Whitlock"],
  ["u-03", "Perrin Upcott"],
  ["u-00", "Kerensa Whitlock"],
  ["u-05", "Cosimo Corrigan"],
  ["u-06", "Nerys Applethwaite"],
  ["u-07", "Marisol Ashgrove"],
  ["u-08", "Kaito Castellane"],
  ["u-10", "Daveth Oakhurst"],
  [null, ""],
];

const OWNER_ROWS = OWNER_FIXTURE.map(([ownerId, owner], index) => ({
  ...genericArtifacts[0]!,
  id: `owner-row-${index}`,
  ownerId,
  owner,
}));

const EXPECTED_OWNER_LABELS = [
  "Cosimo Corrigan",
  "Daveth Oakhurst",
  "Kaito Castellane",
  "Kerensa Whitlock",
  "Kerensa Whitlock",
  "Marisol Ashgrove",
  "Nerys Applethwaite",
  "Perrin Upcott",
  "Saffi Hingorani",
  "Zara Quinn",
  "Unassigned",
];

function ownerLabels(rows: typeof OWNER_ROWS): string[] {
  return artifactGroupDefinitions("owner", undefined, false, rows).map(
    (definition) => definition.label
  );
}
