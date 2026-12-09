import type {
  DocumentCostsRequest,
  DocumentCostsResponse,
} from "@repo/api/src/types/document-costs";
import {
  type Result,
  Result as ResultHelpers,
} from "@repo/api/src/types/result";
import {
  type DocumentCostScopeError,
  readScopedCostPopulation,
  withScopedCostPredicate,
} from "./document-cost-population";
import {
  aggregatesFromPredicate,
  documentCostService,
} from "./document-cost-service";

export const documentCostScopeService = {
  async read(
    organizationId: string,
    userId: string,
    request: DocumentCostsRequest
  ): Promise<Result<DocumentCostsResponse, DocumentCostScopeError>> {
    const { scope, ...unscoped } = request;
    if (!scope) {
      return ResultHelpers.ok(
        await documentCostService.read(organizationId, unscoped)
      );
    }
    const now = new Date();
    if (aggregatesFromPredicate(scope)) {
      return await withScopedCostPredicate(
        organizationId,
        userId,
        scope,
        now,
        (populationSql) =>
          documentCostService.readAggregate(
            organizationId,
            request,
            populationSql,
            now
          )
      );
    }
    const population = await readScopedCostPopulation(
      organizationId,
      userId,
      scope,
      now
    );
    if (!population.ok) {
      return population;
    }
    return ResultHelpers.ok(
      await documentCostService.readPopulation(
        organizationId,
        request,
        population.value,
        now
      )
    );
  },
};
