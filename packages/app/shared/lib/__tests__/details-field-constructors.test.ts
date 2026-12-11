import {
  type DetailsField,
  DetailsReadOnlyKind,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import { DetailsTabFieldId } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { describe, expect, it } from "vitest";
import { automaticField } from "../details-field-constructors";
import { automaticReason } from "../details-lock-copy";

const VALUE = { kind: "text", text: "v5" } as const;

describe("details field constructors", () => {
  it("builds an automatic row for a Details-tab id, typed by that id", () => {
    const row: DetailsField<typeof DetailsTabFieldId.CurrentVersion> =
      automaticField(
        DetailsTabFieldId.CurrentVersion,
        "Current version",
        VALUE
      );

    expect(row).toEqual({
      id: DetailsTabFieldId.CurrentVersion,
      label: "Current version",
      value: VALUE,
      edit: {
        mode: "read-only",
        reason: {
          kind: DetailsReadOnlyKind.NotEditable,
          text: automaticReason,
        },
      },
    });
  });
});
