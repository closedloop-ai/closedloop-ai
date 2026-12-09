import { DocumentStatus } from "@repo/api/src/types/document";
import { expect, expectTypeOf, test } from "vitest";
import { DocumentStatus as PersistedDocumentStatus } from "../generated/enums";

test("the Prisma DocumentStatus enum and the TypeScript const agree", () => {
  expectTypeOf<PersistedDocumentStatus>().toEqualTypeOf<DocumentStatus>();
  expect(new Set(Object.values(PersistedDocumentStatus))).toEqual(
    new Set(Object.values(DocumentStatus))
  );
});
