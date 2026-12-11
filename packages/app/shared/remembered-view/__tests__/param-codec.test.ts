import { describe, expect, it } from "vitest";
import { scalarField } from "../field-kinds";
import { paramCodec } from "../param-codec";

const FIELDS = {
  hide: scalarField<boolean | null>("boolean", { default: null }),
};

const CODEC = paramCodec<typeof FIELDS, "hide">("hide", "hideDone", {
  read: (raw) => (raw === "true" ? true : undefined),
  write: (value) => (value === true ? "true" : undefined),
});

describe("paramCodec", () => {
  it("reads its one param as the field, and a value it cannot spell as no link", () => {
    expect(CODEC.params).toEqual(["hideDone"]);
    expect(CODEC.read(new URLSearchParams("hideDone=true"))).toEqual({
      hide: true,
    });
    expect(CODEC.read(new URLSearchParams("hideDone=no"))).toBeUndefined();
  });

  it("writes the spelled value and deletes the param for one it does not spell", () => {
    const params = new URLSearchParams("hideDone=true&page=2");
    CODEC.write(params, { hide: null });
    expect(params.toString()).toBe("page=2");
    CODEC.write(params, { hide: true });
    expect(params.get("hideDone")).toBe("true");
  });
});
