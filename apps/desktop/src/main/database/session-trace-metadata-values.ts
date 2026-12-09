import { boundedNonNegativeInt } from "./db-helpers.js";

function numberFromMetadata(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function boundedLocFromMetadata(value: unknown): number | undefined {
  return value === undefined
    ? undefined
    : boundedNonNegativeInt(numberFromMetadata(value));
}

function optionalNumberFromMetadata(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function turnCountOperand(value: unknown): number | undefined {
  if (value === undefined) {
    return 0;
  }
  return typeof value === "number" ? boundedNonNegativeInt(value) : undefined;
}

function boundedTurnsFromMetadata(
  userMessages: unknown,
  assistantMessages: unknown
): number | undefined {
  const userTurns = turnCountOperand(userMessages);
  const assistantTurns = turnCountOperand(assistantMessages);
  if (userTurns === undefined || assistantTurns === undefined) {
    return undefined;
  }
  return boundedNonNegativeInt(userTurns + assistantTurns);
}

export {
  boundedLocFromMetadata,
  boundedTurnsFromMetadata,
  optionalNumberFromMetadata,
};
