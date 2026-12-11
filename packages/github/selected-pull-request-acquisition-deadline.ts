import { z } from "zod";

export type SelectedPullRequestAcquisitionOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
};

export type SelectedPullRequestAcquisitionDeadline = {
  signal: AbortSignal;
  dispose(): void;
};

export function createSelectedPullRequestAcquisitionDeadline(
  options: SelectedPullRequestAcquisitionOptions = {}
): SelectedPullRequestAcquisitionDeadline | null {
  const parsed = acquisitionOptionsSchema.safeParse(options);
  if (!parsed.success) {
    return null;
  }

  const controller = new AbortController();
  const callerSignal = parsed.data.signal;
  const abortFromCaller = () => {
    controller.abort(createAbortError("Selected pull-request read cancelled"));
  };

  if (callerSignal?.aborted) {
    abortFromCaller();
  } else {
    callerSignal?.addEventListener("abort", abortFromCaller, { once: true });
  }

  const timeout = setTimeout(() => {
    controller.abort(createAbortError("Selected pull-request read timed out"));
  }, parsed.data.timeoutMs ?? SELECTED_PULL_REQUEST_ACQUISITION_TIMEOUT_MS);

  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timeout);
      callerSignal?.removeEventListener("abort", abortFromCaller);
    },
  };
}

function createAbortError(message: string): Error {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

export const SELECTED_PULL_REQUEST_ACQUISITION_TIMEOUT_MS = 120_000;

const acquisitionOptionsShape = {
  signal: z.instanceof(AbortSignal).optional(),
  timeoutMs: z
    .number()
    .finite()
    .int()
    .positive()
    .max(SELECTED_PULL_REQUEST_ACQUISITION_TIMEOUT_MS)
    .optional(),
} satisfies Record<keyof SelectedPullRequestAcquisitionOptions, z.ZodTypeAny>;

const acquisitionOptionsSchema = z.object(acquisitionOptionsShape).strict();
