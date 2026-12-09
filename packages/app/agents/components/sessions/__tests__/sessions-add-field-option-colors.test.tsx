import type {
  CreateCustomFieldInput,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import type { ColorName } from "@repo/app/custom-fields/components/color-picker";
import { ColorPicker } from "@repo/app/custom-fields/components/color-picker";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionsAddFieldDialog } from "../sessions-list-custom-fields";

const FIELD_TITLE_PATTERN = /Field title/;
const COLOR_TRIGGER_PATTERN = /^Color: /;

afterEach(cleanup);

describe("SessionsAddFieldDialog option colours", () => {
  it("persists the canonical colour id, and a second host renders that colour", async () => {
    const created = await createSingleSelectField();

    expect(created.enumOptions).toEqual([
      { color: "green", name: "Ready", sortOrder: 0 },
    ]);

    cleanup();
    renderInSecondHost(created.enumOptions?.[0]?.color);

    expect(swatchClassName()).toContain("bg-green-500");
    expect(swatchClassName()).not.toContain("bg-gray-300");
    expect(
      screen.getByRole("button", { name: "Color: green" })
    ).toBeInTheDocument();
  });
});

async function createSingleSelectField(): Promise<CreateCustomFieldInput> {
  let captured: CreateCustomFieldInput | undefined;
  const onCreateField = vi.fn((input: CreateCustomFieldInput) => {
    captured = input;
    return {} as CustomFieldWithOptions;
  });
  render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      <SessionsAddFieldDialog
        controller={{
          fields: [],
          onCreateField,
          valuesBySessionId: new Map(),
        }}
        onOpenChange={vi.fn()}
        open
      />
    </FeatureFlagAdapterProvider>
  );

  fireEvent.change(screen.getByRole("textbox", { name: FIELD_TITLE_PATTERN }), {
    target: { value: "Stage" },
  });
  const optionInputs = screen.getAllByPlaceholderText("Type an option name");
  fireEvent.change(optionInputs[0] as HTMLElement, {
    target: { value: "Ready" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create field" }));

  await waitFor(() => expect(onCreateField).toHaveBeenCalledTimes(1));
  if (!captured) {
    throw new Error("the dialog never reached onCreateField");
  }
  return captured;
}

function renderInSecondHost(persistedColor: string | undefined) {
  render(
    <ColorPicker
      onChange={vi.fn()}
      value={(persistedColor ?? null) as ColorName | null}
    />
  );
}

function swatchClassName(): string {
  const trigger = screen.getByRole("button", { name: COLOR_TRIGGER_PATTERN });
  return trigger.querySelector("span")?.className ?? "";
}
