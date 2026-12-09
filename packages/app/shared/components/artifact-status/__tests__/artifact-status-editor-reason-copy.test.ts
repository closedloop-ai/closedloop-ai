import { ArtifactStatusReadOnlyReason } from "@repo/api/src/types/artifact-status-contract";
import { artifactStatusReadOnlyReasonCopy } from "@repo/app/shared/components/artifact-status/artifact-status-editor";
import { automaticReason } from "@repo/app/shared/lib/details-lock-copy";
import { describe, expect, it } from "vitest";

const PROVIDER_DERIVED_SENTENCE = /outside Closedloop/i;
const NOT_PERMITTED_SENTENCE = /do not have permission/i;
const FALLBACK_SENTENCE = "This status cannot be changed here.";
const INVENTED_REASON: string = "invented_by_a_newer_producer";

describe("artifactStatusReadOnlyReasonCopy", () => {
  it("explains each known refusal in its own words", () => {
    expect(
      artifactStatusReadOnlyReasonCopy(
        ArtifactStatusReadOnlyReason.ProviderDerived
      )
    ).toMatch(PROVIDER_DERIVED_SENTENCE);
    expect(
      artifactStatusReadOnlyReasonCopy(
        ArtifactStatusReadOnlyReason.MachineWritten
      )
    ).toBe(automaticReason);
    expect(
      artifactStatusReadOnlyReasonCopy(
        ArtifactStatusReadOnlyReason.NotPermitted
      )
    ).toMatch(NOT_PERMITTED_SENTENCE);
  });

  it("falls back to the generic sentence for an unrecognized status", () => {
    expect(
      artifactStatusReadOnlyReasonCopy(
        ArtifactStatusReadOnlyReason.UnrecognizedStatus
      )
    ).toBe(FALLBACK_SENTENCE);
  });

  it("falls back to the generic sentence for a reason a newer producer invented", () => {
    expect(
      artifactStatusReadOnlyReasonCopy(
        INVENTED_REASON as ArtifactStatusReadOnlyReason
      )
    ).toBe(FALLBACK_SENTENCE);
  });

  it("does not read an inherited object key as a known reason", () => {
    expect(
      artifactStatusReadOnlyReasonCopy(
        "toString" as ArtifactStatusReadOnlyReason
      )
    ).toBe(FALLBACK_SENTENCE);
  });
});
