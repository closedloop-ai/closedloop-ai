import { ApiError } from "@repo/app/shared/api/api-error";
import {
  isTransientDbHostError,
  TransientSourceError,
} from "./transient-source-error.js";

export async function runSource<T>(
  run: () => Promise<T>,
  errorMessage: string,
  code: string,
  transientCode: string
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isTransientDbHostError(error)) {
      throw new TransientSourceError(errorMessage, transientCode);
    }
    throw new ApiError(errorMessage, 500, code);
  }
}
