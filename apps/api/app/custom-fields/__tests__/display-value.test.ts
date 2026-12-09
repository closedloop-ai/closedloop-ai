import { ArtifactType } from "@repo/api/src/types/artifact";
import type { CustomFieldReferenceTarget } from "@repo/api/src/types/custom-field";
import {
  CustomFieldType,
  DISPLAY_VALUE_STRATEGY,
  DisplayValueStrategy,
} from "@repo/api/src/types/custom-field";
import type { BasicUser } from "@repo/api/src/types/user";
import { describe, expect, it } from "vitest";
import {
  formatPeopleDisplayValue,
  formatPersonName,
  formatReferenceDisplayValue,
  resolveDisplayValue,
} from "../display-value";

const user = (
  id: string,
  firstName: string | null,
  lastName: string | null
): BasicUser => ({
  id,
  email: `${id}@example.com`,
  firstName,
  lastName,
  avatarUrl: null,
});

const target = (
  id: string,
  slug: string | null
): CustomFieldReferenceTarget => ({
  id,
  slug,
  name: `${id} name`,
  artifactType: ArtifactType.Document,
  subtype: null,
  status: "OPEN",
});

const ADA = user("u1", "Ada", "Lovelace");
const ALAN = user("u2", "Alan", "Turing");

describe("formatPersonName", () => {
  it("renders 'First L.'", () => {
    expect(formatPersonName({ firstName: "Ada", lastName: "Lovelace" })).toBe(
      "Ada L."
    );
  });

  it("uses the first name alone when there is no last name", () => {
    expect(formatPersonName({ firstName: "Ada", lastName: null })).toBe("Ada");
  });

  it("falls back to a last initial when there is no first name", () => {
    expect(formatPersonName({ firstName: null, lastName: "Lovelace" })).toBe(
      "L."
    );
  });

  it("treats a whitespace-only first name as absent", () => {
    expect(formatPersonName({ firstName: "   ", lastName: "Lovelace" })).toBe(
      "L."
    );
  });

  it("renders a person with neither name as the empty string", () => {
    expect(formatPersonName({ firstName: null, lastName: null })).toBe("");
  });
});

describe("formatPeopleDisplayValue", () => {
  it("joins multiple people in the order given", () => {
    expect(formatPeopleDisplayValue([ADA, ALAN])).toBe("Ada L., Alan T.");
  });

  it("preserves the caller's order rather than imposing one", () => {
    expect(formatPeopleDisplayValue([ALAN, ADA])).toBe("Alan T., Ada L.");
  });

  it("drops a person with neither name rather than rendering a stray comma", () => {
    expect(formatPeopleDisplayValue([user("u3", null, null), ADA])).toBe(
      "Ada L."
    );
  });

  it("renders an empty string for no people", () => {
    expect(formatPeopleDisplayValue([])).toBe("");
  });
});

describe("resolveDisplayValue — PEOPLE (ISS-7215)", () => {
  it("IGNORES the stored string and derives from the live users", () => {
    expect(
      resolveDisplayValue(CustomFieldType.People, "Ada B.", [], [ADA])
    ).toBe("Ada L.");
  });

  it("returns an empty string once the named users no longer resolve", () => {
    expect(resolveDisplayValue(CustomFieldType.People, "Ada L.", [], [])).toBe(
      ""
    );
  });

  it("does not fall through to the reference formatter", () => {
    expect(
      resolveDisplayValue(
        CustomFieldType.People,
        "STALE",
        [target("a", "ISS-A")],
        [ADA]
      )
    ).toBe("Ada L.");
  });
});

describe("resolveDisplayValue — reference types", () => {
  it("ignores the stored string for a reference field", () => {
    expect(
      resolveDisplayValue(
        CustomFieldType.Reference,
        "STALE-TITLE",
        [target("a", "ISS-A")],
        []
      )
    ).toBe("ISS-A");
  });

  it("joins multiple targets for a REFERENCE_MULTI field", () => {
    expect(
      resolveDisplayValue(
        CustomFieldType.ReferenceMulti,
        null,
        [target("a", "ISS-A"), target("b", "ISS-B")],
        []
      )
    ).toBe("ISS-A, ISS-B");
  });

  it("returns an empty string once a reference's targets are gone", () => {
    expect(
      resolveDisplayValue(
        CustomFieldType.Reference,
        "Deleted issue title",
        [],
        []
      )
    ).toBe("");
  });

  it("falls back to the name for a target with no slug", () => {
    expect(
      resolveDisplayValue(
        CustomFieldType.Reference,
        null,
        [target("a", null)],
        []
      )
    ).toBe("a name");
  });
});

describe("resolveDisplayValue — strategy agreement", () => {
  it("returns the stored string for every CachedOnWrite type and derives for every ResolvedOnRead one", () => {
    for (const fieldType of Object.values(CustomFieldType)) {
      const resolved = resolveDisplayValue(fieldType, "STORED", [], [ADA]);
      if (
        DISPLAY_VALUE_STRATEGY[fieldType] === DisplayValueStrategy.CachedOnWrite
      ) {
        expect(resolved).toBe("STORED");
      } else {
        expect(typeof resolved).toBe("string");
        expect(resolved).not.toBe("STORED");
      }
    }
  });

  it("never returns the stored string for PEOPLE, whatever it holds", () => {
    expect(
      resolveDisplayValue(CustomFieldType.People, "anything at all", [], [ADA])
    ).toBe("Ada L.");
  });
});

describe("formatReferenceDisplayValue", () => {
  it("prefers the slug and falls back to the name", () => {
    expect(
      formatReferenceDisplayValue([target("a", "ISS-A"), target("b", null)])
    ).toBe("ISS-A, b name");
  });
});
