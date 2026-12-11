import { logRequestCompleted } from "../route-utils";
import { readResponseErrorCode } from "./request-error-code";
import { readRouteParams } from "./request-route-path";
import { runWithRequestSpanAttribution } from "./request-span-attribution";

export function withRequestCompleted<
  TRequest extends Request,
  TArgs extends unknown[],
>(
  handler: (request: TRequest, ...args: TArgs) => Response | Promise<Response>
): (request: TRequest, ...args: TArgs) => Promise<Response> {
  return (request, ...args) =>
    runWithRequestSpanAttribution(async () => {
      const startMs = globalThis.performance.now();
      const pendingRouteParams = readRouteParams(args[0]);
      let response: Response;
      try {
        response = await handler(request, ...args);
      } catch (error) {
        logRequestCompleted(
          request,
          startMs,
          500,
          undefined,
          await pendingRouteParams
        );
        throw error;
      }
      logRequestCompleted(
        request,
        startMs,
        response.status,
        await readResponseErrorCode(response),
        await pendingRouteParams
      );
      return response;
    });
}
