import {
  type DocumentsIndexReadState,
  DocumentsIndexState,
  resolveDocumentsIndexState,
} from "@repo/app/documents/lib/documents-index-state";
import { describe, expect, it } from "vitest";

const SETTLED: DocumentsIndexReadState = {
  isLoading: false,
  isFetching: false,
  isError: false,
  rowCount: 3,
  matchCount: 3,
  hasSearch: false,
};

function read(
  overrides: Partial<DocumentsIndexReadState>
): DocumentsIndexReadState {
  return { ...SETTLED, ...overrides };
}

describe("resolveDocumentsIndexState", () => {
  it("reports a settled populated read as populated", () => {
    expect(resolveDocumentsIndexState(SETTLED)).toBe(
      DocumentsIndexState.Populated
    );
  });

  it("reports a first read with nothing yet as loading, not empty", () => {
    expect(
      resolveDocumentsIndexState(
        read({ isLoading: true, isFetching: true, rowCount: 0, matchCount: 0 })
      )
    ).toBe(DocumentsIndexState.Loading);
  });

  it("reports an in-flight read with no rows yet as loading, not empty", () => {
    expect(
      resolveDocumentsIndexState(
        read({ isFetching: true, rowCount: 0, matchCount: 0 })
      )
    ).toBe(DocumentsIndexState.Loading);
  });

  it("reports a settled read with no documents as first-use empty", () => {
    expect(
      resolveDocumentsIndexState(read({ rowCount: 0, matchCount: 0 }))
    ).toBe(DocumentsIndexState.FirstUseEmpty);
  });

  it("reports a search that matches none of the existing documents as no-results", () => {
    expect(
      resolveDocumentsIndexState(
        read({ rowCount: 3, matchCount: 0, hasSearch: true })
      )
    ).toBe(DocumentsIndexState.NoResults);
  });

  it("reports a search that narrows without emptying the list as populated", () => {
    expect(
      resolveDocumentsIndexState(
        read({ rowCount: 3, matchCount: 1, hasSearch: true })
      )
    ).toBe(DocumentsIndexState.Populated);
  });

  it("reports a search that matches everything as populated", () => {
    expect(
      resolveDocumentsIndexState(
        read({ rowCount: 3, matchCount: 3, hasSearch: true })
      )
    ).toBe(DocumentsIndexState.Populated);
  });

  it("reports a failed read with no cached rows as a blocking error", () => {
    expect(
      resolveDocumentsIndexState(
        read({ isError: true, rowCount: 0, matchCount: 0 })
      )
    ).toBe(DocumentsIndexState.BlockingError);
  });

  it("reports a failed refresh over cached rows as stale, not as an error and not as populated", () => {
    const state = resolveDocumentsIndexState(read({ isError: true }));
    expect(state).toBe(DocumentsIndexState.StaleAfterFailedRefresh);
    expect(state).not.toBe(DocumentsIndexState.BlockingError);
    expect(state).not.toBe(DocumentsIndexState.Populated);
  });

  it("calls an empty organization first-use empty even while a search is typed", () => {
    expect(
      resolveDocumentsIndexState(
        read({ rowCount: 0, matchCount: 0, hasSearch: true })
      )
    ).toBe(DocumentsIndexState.FirstUseEmpty);
  });

  it("keeps a failed refresh over cached rows stale while the retry is in flight", () => {
    expect(
      resolveDocumentsIndexState(read({ isError: true, isFetching: true }))
    ).toBe(DocumentsIndexState.StaleAfterFailedRefresh);
  });

  it("shows an in-flight retry with nothing cached as loading, not as a standing error", () => {
    expect(
      resolveDocumentsIndexState(
        read({ isError: true, isFetching: true, rowCount: 0, matchCount: 0 })
      )
    ).toBe(DocumentsIndexState.Loading);
  });

  it("splits a failure on the row count alone, naming each side", () => {
    expect(
      resolveDocumentsIndexState(
        read({ isError: true, rowCount: 1, matchCount: 1 })
      )
    ).toBe(DocumentsIndexState.StaleAfterFailedRefresh);
    expect(
      resolveDocumentsIndexState(
        read({ isError: true, rowCount: 0, matchCount: 0 })
      )
    ).toBe(DocumentsIndexState.BlockingError);
  });

  it("keeps a search verdict from outranking an empty population", () => {
    expect(
      resolveDocumentsIndexState(
        read({ rowCount: 0, matchCount: 0, hasSearch: true })
      )
    ).not.toBe(DocumentsIndexState.NoResults);
  });

  it("names a failed refresh whose cached rows all fall outside the search as its own state", () => {
    const state = resolveDocumentsIndexState(
      read({ isError: true, rowCount: 3, matchCount: 0, hasSearch: true })
    );
    expect(state).toBe(DocumentsIndexState.StaleNoResults);
    expect(state).not.toBe(DocumentsIndexState.StaleAfterFailedRefresh);
    expect(state).not.toBe(DocumentsIndexState.NoResults);
  });

  it("keeps a failed refresh whose rows DO match the search on the plain stale state", () => {
    expect(
      resolveDocumentsIndexState(
        read({ isError: true, rowCount: 3, matchCount: 1, hasSearch: true })
      )
    ).toBe(DocumentsIndexState.StaleAfterFailedRefresh);
  });

  it("calls a zero-row read under a narrowing filter empty, not filtered", () => {
    expect(
      resolveDocumentsIndexState(
        read({ rowCount: 0, matchCount: 0, hasSearch: true })
      )
    ).toBe(DocumentsIndexState.FirstUseEmpty);
  });

  it("leaves a narrowed read that still matches rows populated", () => {
    expect(
      resolveDocumentsIndexState(
        read({ rowCount: 2, matchCount: 2, hasSearch: true })
      )
    ).toBe(DocumentsIndexState.Populated);
  });

  it("gives every distinct read its own state, so no two collapse", () => {
    const states = [
      resolveDocumentsIndexState(read({ isLoading: true, rowCount: 0 })),
      resolveDocumentsIndexState(SETTLED),
      resolveDocumentsIndexState(read({ rowCount: 0, matchCount: 0 })),
      resolveDocumentsIndexState(read({ matchCount: 0, hasSearch: true })),
      resolveDocumentsIndexState(read({ isError: true, rowCount: 0 })),
      resolveDocumentsIndexState(read({ isError: true })),
      resolveDocumentsIndexState(
        read({ isError: true, matchCount: 0, hasSearch: true })
      ),
    ];
    expect(new Set(states).size).toBe(7);
  });
});
