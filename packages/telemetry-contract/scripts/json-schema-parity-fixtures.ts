export type SchemaCheck = {
  path: string;
  id: string;
  validPayloads: Array<{
    name: string;
    payload: Record<string, unknown>;
  }>;
  invalidPayloads: Array<{
    name: string;
    payload: Record<string, unknown>;
  }>;
  enumParity?: Array<{
    attribute: string;
    members: readonly string[];
  }>;
};

const NON_BMP_CHARACTER = String.fromCodePoint(0x1_f9_ea);

export const maxUnicodeText = (maxLength: number) =>
  NON_BMP_CHARACTER.repeat(maxLength);

export const overflowUnicodeText = (maxLength: number) =>
  NON_BMP_CHARACTER.repeat(maxLength + 1);

export const identifierText = (length: number) => "E".repeat(length);

export const upperTokenText = (length: number) => "A".repeat(length);

export function assertEnumParity(
  path: string,
  properties: Record<string, Record<string, unknown>>,
  entries: SchemaCheck["enumParity"]
): void {
  for (const entry of entries ?? []) {
    const generated = properties[entry.attribute]?.enum;
    if (!Array.isArray(generated)) {
      throw new Error(
        `${path} declares no enum for ${entry.attribute}; the source constant has ${entry.members.length} member(s)`
      );
    }
    const generatedMembers = [...generated].map(String).sort().join(",");
    const sourceMembers = [...entry.members].sort().join(",");
    if (generatedMembers !== sourceMembers) {
      throw new Error(
        `${path} enum for ${entry.attribute} is [${generatedMembers}] but its source constant is [${sourceMembers}]`
      );
    }
  }
}
