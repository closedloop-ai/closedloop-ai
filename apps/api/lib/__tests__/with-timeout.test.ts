import { describe, expect, it } from "vitest";
import { isTimeoutError } from "../with-timeout";

const LABEL = "stageLabel";
const TIMEOUT_MS = 5000;

describe("isTimeoutError", () => {
  const matchingMessage = `${LABEL} timed out after ${TIMEOUT_MS}ms`;

  const cases: {
    name: string;
    error: unknown;
    label: string;
    expected: boolean;
  }[] = [
    {
      name: "Error with matching label sentinel → true",
      error: new Error(matchingMessage),
      label: LABEL,
      expected: true,
    },
    {
      name: "Error from a different label → false",
      error: new Error("otherLabel timed out after 5000ms"),
      label: LABEL,
      expected: false,
    },
    {
      name: "Error with unrelated message → false",
      error: new Error("prisma connection refused"),
      label: LABEL,
      expected: false,
    },
    {
      name: "non-Error value (string) → false",
      error: `${LABEL} timed out after 5000ms`,
      label: LABEL,
      expected: false,
    },
    {
      name: "non-Error value (null) → false",
      error: null,
      label: LABEL,
      expected: false,
    },
  ];

  it.each(cases)("$name", ({ error, label, expected }) => {
    expect(isTimeoutError(error, label)).toBe(expected);
  });
});
