import type { CustomFieldEnumOption } from "@repo/api/src/types/custom-field";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EnumOptionBuilder } from "../enum-option-builder";

const FIELD_ID = "field-1";
const COLOR_TRIGGER_PATTERN = /^Color: /;
const WHITESPACE_PATTERN = /\s+/;

let serverOptions: CustomFieldEnumOption[] = [];

vi.mock("@repo/app/custom-fields/hooks/use-custom-fields", () => ({
  useCustomFieldEnumOptions: () => ({ data: serverOptions }),
  useCreateEnumOption: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateEnumOption: () => ({ mutate: vi.fn(), isPending: false }),
  useReorderEnumOptions: () => ({ mutate: vi.fn(), isPending: false }),
}));

afterEach(() => {
  cleanup();
  serverOptions = [];
});

describe("EnumOptionBuilder stored option colours", () => {
  it("reads a canonical id, and a legacy Tailwind class, as the colour its author picked", () => {
    serverOptions = [
      option("opt-1", "Ready", 0, "bg-success"),
      option("opt-2", "Blocked", 1, "purple"),
    ];

    renderBuilder();

    expect(swatchClasses()).toEqual(["bg-green-500", "bg-purple-500"]);
    expect(triggerLabels()).toEqual(["Color: green", "Color: purple"]);
  });

  it("keeps an uncoloured option uncoloured rather than naming it none", () => {
    serverOptions = [option("opt-1", "Ready", 0, "none")];

    renderBuilder();

    expect(swatchClasses()).toEqual(["bg-gray-300"]);
    expect(triggerLabels()).toEqual(["Color: none"]);
  });
});

function renderBuilder() {
  render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <EnumOptionBuilder fieldId={FIELD_ID} />
    </FeatureFlagAdapterProvider>
  );
}

function colorTriggers(): HTMLElement[] {
  return screen.getAllByRole("button", { name: COLOR_TRIGGER_PATTERN });
}

function swatchClasses(): string[] {
  return colorTriggers().map(
    (trigger) =>
      trigger
        .querySelector("span")
        ?.className.split(WHITESPACE_PATTERN)
        .find((token) => token.startsWith("bg-")) ?? ""
  );
}

function triggerLabels(): (string | null)[] {
  return colorTriggers().map((trigger) => trigger.getAttribute("aria-label"));
}

function option(
  id: string,
  name: string,
  sortOrder: number,
  color: string
): CustomFieldEnumOption {
  return {
    id,
    customFieldId: FIELD_ID,
    name,
    color,
    enabled: true,
    sortOrder,
  };
}
