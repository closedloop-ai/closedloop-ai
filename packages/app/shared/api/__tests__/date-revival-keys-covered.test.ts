import { describe, expect, it } from "vitest";
import { DATE_REVIVAL_KEYS } from "../date-revival-keys";
import {
  discoverFixtureKeys,
  discoverFixtureSources,
  discoverResponseContractDateKeys,
  loadRepoSources,
} from "./date-revival-discovery";

const MIN_ROUTE_PAYLOADS = 100;
const MIN_REACHED_DECLARATIONS = 200;
const MIN_DATE_KEYS = 20;

describe("DATE_REVIVAL_KEYS covers the response contract (ISS-5771)", () => {
  const discovered = discoverResponseContractDateKeys(loadRepoSources());

  it("reaches a non-trivial response surface", () => {
    expect(discovered.routePayloadCount).toBeGreaterThan(MIN_ROUTE_PAYLOADS);
    expect(discovered.reachedDeclarationCount).toBeGreaterThan(
      MIN_REACHED_DECLARATIONS
    );
    expect(discovered.keys.size).toBeGreaterThan(MIN_DATE_KEYS);
  });

  it("revives every key a response contract declares as a `Date`", () => {
    const missing = [...discovered.keys].filter(
      (key) => !DATE_REVIVAL_KEYS.has(key)
    );

    expect(
      missing,
      `These properties are declared \`Date\` on a type an API route serializes, but the API client would hand back a \`string\`. Add them to DATE_REVIVAL_KEYS: ${missing.join(", ")}`
    ).toEqual([]);
  });

  it("revives no key that no response contract declares as a `Date`", () => {
    const extra = [...DATE_REVIVAL_KEYS].filter(
      (key) => !discovered.keys.has(key)
    );

    expect(
      extra,
      `These keys are revived into \`Date\` but no route-served type declares them as one, so the runtime shape contradicts the contract. Remove them from DATE_REVIVAL_KEYS — or, if the field really is served by a route this scan cannot see (a handler that bypasses the route-auth wrappers), give that route its wrapper so its payload is declared where the guard can read it: ${extra.join(", ")}`
    ).toEqual([]);
  });

  it("has no array-of-Date response field, which the reviver cannot key", () => {
    expect(discovered.arrayKeys).toEqual([]);
  });
});

describe("response-contract discovery (ISS-5771)", () => {
  it("reads an explicit `Date` property signature", () => {
    const keys = discoverFixtureKeys(
      "type FixturePayload = { explicitFixtureAt: Date };"
    );

    expect([...keys]).toContain("explicitFixtureAt");
  });

  it("reads a `z.coerce.date()` field behind a `z.infer` payload", () => {
    const keys = discoverFixtureKeys(
      `export const FixtureSchema = z.object({ coercedFixtureAt: z.coerce.date(), name: z.string() });
       type FixturePayload = z.infer<typeof FixtureSchema>;`
    );

    expect([...keys]).toContain("coercedFixtureAt");
    expect([...keys]).not.toContain("name");
  });

  it("reads a bare `z.date()` field and one behind a union", () => {
    const keys = discoverFixtureKeys(
      `export const FixtureSchema = z.object({
         bareFixtureAt: z.date(),
         unionFixtureAt: z.union([z.string(), z.date()]).transform((v) => v),
       });
       type FixturePayload = z.infer<typeof FixtureSchema>;`
    );

    expect([...keys]).toContain("bareFixtureAt");
    expect([...keys]).toContain("unionFixtureAt");
  });

  it("follows a nested schema reached from the payload schema", () => {
    const keys = discoverFixtureKeys(
      `export const NestedFixtureSchema = z.object({ nestedFixtureAt: z.coerce.date() });
       export const FixtureSchema = z.object({ nested: NestedFixtureSchema });
       type FixturePayload = z.infer<typeof FixtureSchema>;`
    );

    expect([...keys]).toContain("nestedFixtureAt");
  });

  it("ignores a schema no route payload reaches", () => {
    const keys = discoverFixtureKeys(
      `export const StrandedSchema = z.object({ strandedFixtureAt: z.coerce.date() });
       export type StrandedPayload = z.infer<typeof StrandedSchema>;
       type FixturePayload = { explicitFixtureAt: Date };`
    );

    expect([...keys]).toContain("explicitFixtureAt");
    expect([...keys]).not.toContain("strandedFixtureAt");
  });

  it("ignores a callback parameter that merely mentions `Date`", () => {
    const keys = discoverFixtureKeys(
      "type FixturePayload = { onFixturePicked: (value: Date) => void };"
    );

    expect([...keys]).not.toContain("onFixturePicked");
  });

  it("reports an array-of-`Date` field, which the reviver cannot key", () => {
    const discovered = discoverFixtureSources(
      "type FixturePayload = { fixtureDatesAt: Date[] };"
    );

    expect(discovered.arrayKeys).toEqual(["fixtureDatesAt"]);
  });

  it("carries the owning key through a `string` type alias", () => {
    const discovered = discoverFixtureSources(
      `type FixtureStampAlias = string;
       type FixturePayload = { aliasedStringFixtureAt: FixtureStampAlias };`
    );

    expect([...discovered.stringKeys]).toContain("aliasedStringFixtureAt");
    expect([...discovered.keys]).not.toContain("aliasedStringFixtureAt");
  });

  it("carries the owning key through a nullable `Date` type alias", () => {
    const discovered = discoverFixtureSources(
      `type FixtureMomentAlias = Date;
       type FixturePayload = { aliasedDateFixtureAt: FixtureMomentAlias | null };`
    );

    expect([...discovered.keys]).toContain("aliasedDateFixtureAt");
  });

  it("carries the owning key through a chain of `string` aliases", () => {
    const discovered = discoverFixtureSources(
      `type FixtureInnerAlias = string;
       type FixtureOuterAlias = FixtureInnerAlias;
       type FixturePayload = { chainedStringFixtureAt: FixtureOuterAlias };`
    );

    expect([...discovered.stringKeys]).toContain("chainedStringFixtureAt");
  });

  it("carries the owning key through a reusable Zod string schema", () => {
    const discovered = discoverFixtureSources(
      `export const FixtureStampSchema = z.string();
       export const FixtureSchema = z.object({ schemaStringFixtureAt: FixtureStampSchema.optional() });
       type FixturePayload = z.infer<typeof FixtureSchema>;`
    );

    expect([...discovered.stringKeys]).toContain("schemaStringFixtureAt");
    expect([...discovered.keys]).not.toContain("schemaStringFixtureAt");
  });

  it("carries the owning key through a reusable Zod date schema", () => {
    const discovered = discoverFixtureSources(
      `export const FixtureMomentSchema = z.coerce.date();
       export const FixtureSchema = z.object({ schemaDateFixtureAt: FixtureMomentSchema });
       type FixturePayload = z.infer<typeof FixtureSchema>;`
    );

    expect([...discovered.keys]).toContain("schemaDateFixtureAt");
  });

  it("does not attribute an object's inner scalar to the property holding it", () => {
    const discovered = discoverFixtureSources(
      `type FixtureNested = { innerStringFixtureAt: string };
       type FixturePayload = { nestedFixtureHolder: FixtureNested };`
    );

    expect([...discovered.stringKeys]).toContain("innerStringFixtureAt");
    expect([...discovered.stringKeys]).not.toContain("nestedFixtureHolder");
    expect([...discovered.keys]).not.toContain("nestedFixtureHolder");
  });

  it("does not attribute a Zod object schema's inner date to its holder", () => {
    const discovered = discoverFixtureSources(
      `export const FixtureNestedSchema = z.object({ innerDateFixtureAt: z.coerce.date() });
       export const FixtureSchema = z.object({ holderFixtureField: FixtureNestedSchema });
       type FixturePayload = z.infer<typeof FixtureSchema>;`
    );

    expect([...discovered.keys]).toContain("innerDateFixtureAt");
    expect([...discovered.stringKeys]).not.toContain("holderFixtureField");
  });
});
