import { describe, expect, it } from "vitest";
import { idListField } from "../field-kinds";

describe("remembered field kinds", () => {
  it("idListField keeps the distinct ids `keep` accepts and rejects a non-list", () => {
    const field = idListField({
      default: [],
      keep: (id) => id.startsWith("cf:"),
      optionsMenu: true,
    });
    expect(field.parse(["cf:a", 2, "cf:a", "name", ""])).toEqual(["cf:a"]);
    expect(field.parse([])).toEqual([]);
    expect(field.parse(["name"])).toBeUndefined();
    expect(field.parse("cf:a")).toBeUndefined();
    expect(field.optionsMenu).toBe(true);
  });
});
