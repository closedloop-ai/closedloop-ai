import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  DOCUMENT_EDITOR_DETAILS_TEST_ID,
  DocumentEditorDetails,
} from "../document-editor-details";

const ACTIVITY_BUTTON_NAME = /activity/i;

describe("DocumentEditorDetails", () => {
  test("renders child sections without duplicating Sessions or Activity", () => {
    render(
      <DocumentEditorDetails>
        <div>Relationships section</div>
      </DocumentEditorDetails>
    );
    expect(screen.getByText("Relationships section")).toBeInTheDocument();
    expect(
      screen.getByTestId(DOCUMENT_EDITOR_DETAILS_TEST_ID).children
    ).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: ACTIVITY_BUTTON_NAME })
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Related Sessions")).not.toBeInTheDocument();
  });
});
