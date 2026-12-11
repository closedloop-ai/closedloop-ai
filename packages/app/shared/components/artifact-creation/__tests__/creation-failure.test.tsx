import { ApiError } from "@repo/app/shared/api/api-error";
import { API_TIMEOUT_ERROR_CODE } from "@repo/app/shared/api/api-timeout";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  CreationFailureAlert,
  describeCreateTimeout,
} from "../creation-failure";

describe("describeCreateTimeout (ISS-6146)", () => {
  it("gives the canonical timeout account for a client deadline", () => {
    const timeout = new ApiError("timed out", 0, API_TIMEOUT_ERROR_CODE);
    expect(describeCreateTimeout(timeout)).toEqual({
      description:
        "This took longer than expected, so we stopped waiting for a response. It may still be finishing.",
      remediation: [
        "Give it a moment, then refresh to see whether it completed.",
        "Try again if nothing changed.",
      ],
      title: "We stopped waiting",
    });
  });

  it("is null for a rejection that is not a client deadline", () => {
    expect(describeCreateTimeout(new Error("Forbidden"))).toBeNull();
    expect(describeCreateTimeout(new ApiError("Forbidden", 403))).toBeNull();
  });
});

describe("CreationFailureAlert (ISS-6146)", () => {
  it("draws the heading, the sentence and each remediation step under its id", () => {
    render(
      <CreationFailureAlert
        failure={{
          title: "Heading",
          description: "Sentence",
          remediation: ["First step", "Second step"],
        }}
        id="failure"
      />
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveAttribute("id", "failure");
    expect(alert).toHaveTextContent("Heading");
    expect(alert).toHaveTextContent("Sentence");
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent)
    ).toEqual(["First step", "Second step"]);
  });

  it("draws no heading and no list when the account has neither", () => {
    render(
      <CreationFailureAlert
        failure={{ description: "Sentence" }}
        id="failure"
      />
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Sentence");
    expect(screen.queryByRole("list")).toBeNull();
  });
});
