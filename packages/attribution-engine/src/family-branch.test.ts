import { describe, expect, it } from "vitest";
import { type Artifact, ArtifactKind } from "./evidence-terms.ts";
import { familyPaid } from "./family-branch.ts";
import { Basis, decided, Reason, Remainder, unknown } from "./recipient.ts";

describe("family branch", () => {
  const branch: Artifact = { kind: ArtifactKind.Branch, id: "feature/display" };
  const family = { branch, last: "2026-10-19T23:35:59.137Z" };
  const early = "2026-10-19T21:01:25.165Z";

  it("pays only shares left Unknown for missing launch evidence, keeping their weight", () => {
    const launch = { ...unknown(Reason.MissingLaunch), weight: 0.5 };
    const other = unknown(Reason.MissingEvidence);
    const named = decided(branch, Basis.Trace, Reason.TracedUse);
    expect(familyPaid([launch, other, named], family, early)).toEqual([
      { ...decided(branch, Basis.Trace, Reason.WorkspaceWrite), weight: 0.5 },
      other,
      named,
    ]);
  });

  it("changes nothing without a single family branch", () => {
    const launch = unknown(Reason.MissingLaunch);
    expect(familyPaid([launch], undefined, early)).toEqual([launch]);
    expect(launch.recipient).toEqual({ kind: Remainder.Unknown });
  });
});
