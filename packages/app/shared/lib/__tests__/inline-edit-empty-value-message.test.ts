import { describe, expect, it } from "vitest";
import {
  InlineEditSubject,
  inlineEditEmptyValueMessage,
} from "../inline-edit-empty-value-message";

describe("inlineEditEmptyValueMessage", () => {
  it("refuses each title in the words that field already shipped", () => {
    expect(inlineEditEmptyValueMessage(InlineEditSubject.DocumentTitle)).toBe(
      "Title cannot be empty"
    );
    expect(inlineEditEmptyValueMessage(InlineEditSubject.ProjectTitle)).toBe(
      "Project title cannot be empty"
    );
  });
});
