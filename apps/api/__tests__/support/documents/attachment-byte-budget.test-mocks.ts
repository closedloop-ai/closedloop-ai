import { Result } from "@repo/api/src/types/result";

/**
 * Admits every write: suites whose DB double cannot run the budget's advisory
 * lock and aggregate. The budget itself is covered against a real database in
 * `app/documents/attachment-byte-budget.integration.test.ts`.
 */
export function admitAllByteBudgetMock() {
  return {
    writeWithinDocumentAttachmentByteBudget: async <T>(
      _input: unknown,
      write: () => Promise<T>
    ) => Result.ok(await write()),
  };
}
