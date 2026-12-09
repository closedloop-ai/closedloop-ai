import { SHARED_AGENT_COMPONENTS_TRANSIENT_ERROR_CODE } from "../../shared/shared-agent-components-contract.js";
import { SHARED_AGENT_SESSIONS_TRANSIENT_ERROR_CODE } from "../../shared/shared-agent-sessions-contract.js";
import { SHARED_BRANCHES_TRANSIENT_ERROR_CODE } from "../../shared/shared-branches-contract.js";
import { isTransientDbHostErrorMessage } from "../../shared/transient-db-host-error.js";

export class TransientSourceError extends Error {
  readonly name = "TransientSourceError";
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

export function isTransientDbHostError(error: unknown): boolean {
  if (error instanceof TransientSourceError) {
    return true;
  }
  const message = extractErrorMessage(error);
  return (
    isTransientDbHostErrorMessage(message) ||
    messageCarriesTransientCode(message)
  );
}

function messageCarriesTransientCode(message: string | null): boolean {
  if (message === null) {
    return false;
  }
  for (const code of KNOWN_TRANSIENT_ERROR_CODES) {
    if (message.includes(code)) {
      return true;
    }
  }
  return false;
}

const KNOWN_TRANSIENT_ERROR_CODES: ReadonlySet<string> = new Set([
  SHARED_AGENT_SESSIONS_TRANSIENT_ERROR_CODE,
  SHARED_BRANCHES_TRANSIENT_ERROR_CODE,
  SHARED_AGENT_COMPONENTS_TRANSIENT_ERROR_CODE,
]);

export function isTransientSourceError(error: unknown): boolean {
  if (error instanceof TransientSourceError) {
    return true;
  }
  if (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    typeof (error as { code: unknown }).code === "string" &&
    KNOWN_TRANSIENT_ERROR_CODES.has((error as { code: string }).code)
  ) {
    return true;
  }
  return messageCarriesTransientCode(extractErrorMessage(error));
}

function extractErrorMessage(error: unknown): string | null {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  if (
    error !== null &&
    typeof error === "object" &&
    "message" in error &&
    typeof (error as { message: unknown }).message === "string"
  ) {
    return (error as { message: string }).message;
  }
  return null;
}
