export const parseError = (error: unknown): string => {
  try {
    return readErrorMessage(error);
  } catch {
    return UNREADABLE_ERROR_MESSAGE;
  }
};

function readErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (error && typeof error === "object" && "message" in error) {
    return typeof error.message === "string"
      ? error.message
      : String(error.message);
  }
  return String(error);
}

export const UNREADABLE_ERROR_MESSAGE = "[unreadable error]";
