import { getPrismaErrorCode } from "@/lib/db-utils";

export async function runIdempotentTraceWrite<T>(
  clientId: string | null,
  run: () => Promise<T>
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!clientId || getPrismaErrorCode(error) !== "P2002") {
      throw error;
    }
    return run();
  }
}
