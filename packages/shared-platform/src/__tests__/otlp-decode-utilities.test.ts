import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  asOtlpRecord,
  asOtlpRecordArray,
  decodeOtlpAnyValue,
  decodeOtlpAttributes,
  decodeOtlpBytesToHex,
  numberFromOtlpValue,
} from "../otlp/decode-utilities";

function stringAttribute(key: string, value: string): Record<string, unknown> {
  return { key, value: { stringValue: value } };
}

describe("decodeOtlpAttributes", () => {
  test("keeps a __proto__ attribute as a real own key (ISS-8565)", () => {
    const decoded = decodeOtlpAttributes([
      stringAttribute("__proto__", "sentinel"),
      stringAttribute("service.name", "claude-code"),
    ]);

    assert.deepEqual(Object.keys(decoded).sort(), [
      "__proto__",
      "service.name",
    ]);
    // biome-ignore lint/suspicious/noProto: ISS-8565 regression — the hostile key IS the subject under test
    assert.equal(decoded.__proto__, "sentinel");
    assert.equal(Object.getPrototypeOf(decoded), Object.prototype);
  });

  test("decodes ordinary attributes byte-identically", () => {
    const decoded = decodeOtlpAttributes([
      stringAttribute("b", "2"),
      stringAttribute("a", "1"),
    ]);

    assert.equal(JSON.stringify(decoded), '{"b":"2","a":"1"}');
  });

  test("decodes an ArrayValue with no members as an empty list, not as nothing", () => {
    const decoded = decodeOtlpAttributes([
      { key: "empty", value: { arrayValue: {} } },
      {
        key: "members",
        value: { arrayValue: { values: [{ stringValue: "a" }] } },
      },
      { key: "nothing", value: {} },
    ]);

    assert.deepEqual(decoded.empty, []);
    assert.deepEqual(decoded.members, ["a"]);
    assert.equal(decoded.nothing, undefined);
    assert.equal("nothing" in decoded, true);
  });

  test("skips an attribute with no key", () => {
    const decoded = decodeOtlpAttributes([
      { value: { stringValue: "orphan" } },
      stringAttribute("kept", "yes"),
    ]);

    assert.deepEqual(Object.keys(decoded), ["kept"]);
  });
});

describe("asOtlpRecordArray", () => {
  test("returns an empty list for a non-array", () => {
    assert.deepEqual(asOtlpRecordArray({ 0: { a: 1 } }), []);
    assert.deepEqual(asOtlpRecordArray(undefined), []);
  });

  test("keeps only non-null objects from an array", () => {
    const kept = { a: 1 };
    assert.deepEqual(asOtlpRecordArray([kept, null, "x", 3, kept]), [
      kept,
      kept,
    ]);
  });
});

describe("decodeOtlpAnyValue", () => {
  test("returns undefined for a missing value", () => {
    assert.equal(decodeOtlpAnyValue(undefined), undefined);
  });

  test("decodes a boolValue, including false", () => {
    assert.equal(decodeOtlpAnyValue({ boolValue: false }), false);
    assert.equal(decodeOtlpAnyValue({ boolValue: true }), true);
  });

  test("ignores a non-boolean boolValue", () => {
    assert.equal(decodeOtlpAnyValue({ boolValue: "true" }), undefined);
  });

  test("decodes intValue as a number or a numeric string", () => {
    assert.equal(decodeOtlpAnyValue({ intValue: 7 }), 7);
    assert.equal(decodeOtlpAnyValue({ intValue: "-42" }), -42);
  });

  test("falls back to doubleValue when intValue is absent", () => {
    assert.equal(decodeOtlpAnyValue({ doubleValue: "1.5" }), 1.5);
  });

  test("prefers stringValue over every other member", () => {
    assert.equal(
      decodeOtlpAnyValue({
        stringValue: "",
        boolValue: true,
        intValue: 1,
        doubleValue: 2.5,
        arrayValue: { values: [] },
        bytesValue: "b",
      }),
      ""
    );
  });

  test("returns bytesValue when no scalar or array decodes", () => {
    const bytes = Buffer.from([1, 2]);
    assert.equal(decodeOtlpAnyValue({ bytesValue: bytes }), bytes);
  });

  test("treats an arrayValue whose values is not an array as no array", () => {
    assert.equal(
      decodeOtlpAnyValue({ arrayValue: { values: "a" }, bytesValue: "b" }),
      "b"
    );
  });

  test("treats a null arrayValue as no array", () => {
    assert.equal(
      decodeOtlpAnyValue({ arrayValue: null, bytesValue: "b" }),
      "b"
    );
  });

  test("decodes nested array members recursively", () => {
    assert.deepEqual(
      decodeOtlpAnyValue({
        arrayValue: {
          values: [{ intValue: "3" }, { arrayValue: { values: [] } }],
        },
      }),
      [3, []]
    );
  });
});

describe("numberFromOtlpValue", () => {
  test("parses numbers and decimal strings", () => {
    assert.equal(numberFromOtlpValue(0), 0);
    assert.equal(numberFromOtlpValue("12.25"), 12.25);
  });

  test("rejects non-numeric strings and other types", () => {
    assert.equal(numberFromOtlpValue("1e3"), undefined);
    assert.equal(numberFromOtlpValue(""), undefined);
    assert.equal(numberFromOtlpValue("12abc"), undefined);
    assert.equal(numberFromOtlpValue(true), undefined);
    assert.equal(numberFromOtlpValue([5]), undefined);
  });
});

describe("decodeOtlpBytesToHex", () => {
  test("decodes a base64 string to hex", () => {
    assert.equal(decodeOtlpBytesToHex("AQL/", { bytes: "base64" }), "0102ff");
  });

  test("returns empty for a non-string in base64 mode", () => {
    assert.equal(
      decodeOtlpBytesToHex(Buffer.from([1]), { bytes: "base64" }),
      ""
    );
  });

  test("hex-encodes a Buffer in buffer mode", () => {
    assert.equal(
      decodeOtlpBytesToHex(Buffer.from([10, 255]), { bytes: "buffer" }),
      "0aff"
    );
  });

  test("returns empty for a non-Buffer in buffer mode", () => {
    assert.equal(decodeOtlpBytesToHex("AQL/", { bytes: "buffer" }), "");
  });
});

describe("asOtlpRecord", () => {
  test("returns a plain object as-is", () => {
    const record = { a: 1 };
    assert.equal(asOtlpRecord(record), record);
  });

  test("returns an empty object for arrays, null and scalars", () => {
    assert.deepEqual(asOtlpRecord([1]), {});
    assert.deepEqual(asOtlpRecord(null), {});
    assert.deepEqual(asOtlpRecord("x"), {});
  });
});
