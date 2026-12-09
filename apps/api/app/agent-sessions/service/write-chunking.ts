import { POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";

export function bindParameterChunkSize(
  bindParametersPerRow: number,
  fixedBindParameters: number
): number {
  return Math.max(
    1,
    Math.floor(bindParameterBudget(fixedBindParameters) / bindParametersPerRow)
  );
}

export const PRISMA_IMPLICIT_BIND_PARAMETERS = 2;

const PRISMA_UPDATE_MANY_IMPLICIT_BIND_PARAMETERS = 3;

export function updateManyBindParameterChunkSize(
  bindParametersPerRow: number,
  fixedBindParameters: number
): number {
  return bindParameterChunkSize(
    bindParametersPerRow,
    fixedBindParameters +
      PRISMA_UPDATE_MANY_IMPLICIT_BIND_PARAMETERS -
      PRISMA_IMPLICIT_BIND_PARAMETERS
  );
}

function bindParameterBudget(fixedBindParameters: number): number {
  return Math.max(
    1,
    POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS -
      PRISMA_IMPLICIT_BIND_PARAMETERS -
      fixedBindParameters
  );
}
