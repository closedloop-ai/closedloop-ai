import { describe, expect, it } from "vitest";
import { createModelDouble } from "@/__tests__/support/read-narrowing-projection.test-db";

const ORG_ID = "org-1";
const OTHER_ORG_ID = "org-2";

const ARTIFACT_RELATION_THROW =
  /cannot model the relation filter on "artifact"/;
const OWNER_RELATION_THROW = /cannot model the relation filter on "owner"/;
const COMPOUND_UNIQUE_THROW = /compound-unique key "bucket_subject"/;
const OPERATOR_THROW = /cannot model the operator/;

const JSON_PATH_PREDICATE = { path: "$.lane", string_contains: "backfill" };

describe("relation filters in the read-narrowing double", () => {
  it("throws when the fixture omits the related row instead of matching a same-named root column", () => {
    const sessionDetail = createModelDouble([
      {
        artifactId: "artifact-1",
        organizationId: ORG_ID,
        computeTargetId: "target-1",
      },
    ]);

    expect(() =>
      sessionDetail.findFirst({
        where: {
          artifactId: "artifact-1",
          artifact: { organizationId: ORG_ID },
        },
        select: { artifactId: true },
      })
    ).toThrow(ARTIFACT_RELATION_THROW);
  });

  it("throws on the explicit `is` spelling of the same absent relation", () => {
    const sessionDetail = createModelDouble([
      { artifactId: "artifact-1", organizationId: ORG_ID },
    ]);

    expect(() =>
      sessionDetail.findFirst({
        where: { artifact: { is: { organizationId: ORG_ID } } },
        select: { artifactId: true },
      })
    ).toThrow(ARTIFACT_RELATION_THROW);
  });

  it("applies the predicate to the embedded related row, so a foreign org is excluded", async () => {
    const sessionDetail = createModelDouble([
      {
        artifactId: "artifact-1",
        organizationId: ORG_ID,
        artifact: { organizationId: OTHER_ORG_ID },
      },
    ]);

    const row = await sessionDetail.findFirst({
      where: { artifact: { organizationId: ORG_ID } },
      select: { artifactId: true },
    });

    expect(row).toBeNull();
  });

  it("matches through the embedded related row when the org does own it", async () => {
    const sessionDetail = createModelDouble([
      { artifactId: "artifact-1", artifact: { organizationId: ORG_ID } },
    ]);

    const row = await sessionDetail.findFirst({
      where: { artifact: { organizationId: ORG_ID } },
      select: { artifactId: true },
    });

    expect(row).toEqual({ artifactId: "artifact-1" });
  });

  it("still models a compound-unique key spelled as its joined field list", async () => {
    const rateLimit = createModelDouble([
      { bucket: "attachment-upload", subject: "user-1", count: 3 },
    ]);

    const row = await rateLimit.findUnique({
      where: {
        bucket_subject: { bucket: "attachment-upload", subject: "user-1" },
      },
      select: { count: true },
    });

    expect(row).toEqual({ count: 3 });
  });

  it("refuses a nested key whose sub-keys are columns but whose name is not their joined spelling", () => {
    const record = createModelDouble([{ id: "row-1", organizationId: ORG_ID }]);

    expect(() =>
      record.findFirst({
        where: { owner: { organizationId: ORG_ID } },
        select: { id: true },
      })
    ).toThrow(OWNER_RELATION_THROW);
  });

  it("reports a compound-unique key whose sub-columns the fixture lacks rather than silently not matching", () => {
    const rateLimit = createModelDouble([{ bucket: "attachment-upload" }]);

    expect(() =>
      rateLimit.findUnique({
        where: {
          bucket_subject: { bucket: "attachment-upload", subject: "user-1" },
        },
        select: { bucket: true },
      })
    ).toThrow(COMPOUND_UNIQUE_THROW);
  });

  it("refuses a Json predicate instead of answering it as a relation filter", () => {
    const desktopCommand = createModelDouble([
      { id: "cmd-1", metadata: { ...JSON_PATH_PREDICATE } },
    ]);

    expect(() =>
      desktopCommand.findFirst({
        where: { metadata: JSON_PATH_PREDICATE },
        select: { id: true },
      })
    ).toThrow(OPERATOR_THROW);
  });

  it("blames the clause, not the fixture, for a Json predicate over a null column", () => {
    const desktopCommand = createModelDouble([{ id: "cmd-1", metadata: null }]);

    expect(() =>
      desktopCommand.findFirst({
        where: { metadata: JSON_PATH_PREDICATE },
        select: { id: true },
      })
    ).toThrow(OPERATOR_THROW);
  });

  it("keeps an unmodelled multi-operator column range on the generic operator throw", () => {
    const tokenEvent = createModelDouble([
      { id: "e-1", eventCreatedAt: new Date("2026-09-04T00:00:00.000Z") },
    ]);

    expect(() =>
      tokenEvent.findMany({
        where: {
          eventCreatedAt: {
            gte: new Date("2026-09-01T00:00:00.000Z"),
            lte: new Date("2026-09-05T00:00:00.000Z"),
          },
        },
        select: { id: true },
      })
    ).toThrow(OPERATOR_THROW);
  });
});
