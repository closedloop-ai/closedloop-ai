import { ArtifactType } from "@repo/database";
import { describe, expect, it } from "vitest";
import { documentWhere } from "@/lib/artifact-adapters";
import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";

const ORG_ID = "4f7d2a10-0000-7000-8000-000000000001";
const DOC_ID = "4f7d2a10-0000-7000-8000-000000000002";

describe("documentWhere", () => {
  it("binds the caller predicate once and appends source visibility", () => {
    expect(
      documentWhere({ id: { in: [DOC_ID] }, organizationId: ORG_ID })
    ).toEqual({
      id: { in: [DOC_ID] },
      organizationId: ORG_ID,
      type: ArtifactType.DOCUMENT,
      AND: [sourceVisibleArtifactWhere(ORG_ID)],
    });
  });

  it("keeps a caller AND list alongside source visibility", () => {
    const frozen = { status: { not: "FROZEN" } };

    expect(
      documentWhere({ id: DOC_ID, organizationId: ORG_ID, AND: [frozen] })
    ).toEqual({
      id: DOC_ID,
      organizationId: ORG_ID,
      type: ArtifactType.DOCUMENT,
      AND: [frozen, sourceVisibleArtifactWhere(ORG_ID)],
    });
  });

  it("keeps a single caller AND clause alongside source visibility", () => {
    const frozen = { status: { not: "FROZEN" } };

    expect(
      documentWhere({ id: DOC_ID, organizationId: ORG_ID, AND: frozen })
    ).toEqual({
      id: DOC_ID,
      organizationId: ORG_ID,
      type: ArtifactType.DOCUMENT,
      AND: [frozen, sourceVisibleArtifactWhere(ORG_ID)],
    });
  });
});
