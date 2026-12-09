import { POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";

export const BIND_PARAMETERS_RESERVED_PER_STATEMENT = 767;

export const INVENTORY_USAGE_ID_CHUNK_SIZE =
  POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS -
  BIND_PARAMETERS_RESERVED_PER_STATEMENT;

export function orArmsPerStatement(
  otherBindCount: number,
  armBindWidth: number,
  shares: number
): number {
  const available = Math.floor(
    (INVENTORY_USAGE_ID_CHUNK_SIZE - otherBindCount) / shares
  );
  return Math.max(1, Math.floor(available / armBindWidth));
}
