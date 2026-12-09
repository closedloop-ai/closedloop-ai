import { DeadEndFlowReason } from "../../shared/dead-end-telemetry-contract";

export function resolveFailedReadReason(
  httpStatus: number | null
): DeadEndFlowReason {
  return isPermissionStatus(httpStatus)
    ? DeadEndFlowReason.PermissionDenied
    : DeadEndFlowReason.FetchFailed;
}

export function httpStatusFields(httpStatus: number | null): {
  httpStatus?: number;
} {
  return httpStatus === null ? {} : { httpStatus };
}

function isPermissionStatus(httpStatus: number | null): boolean {
  return httpStatus === 401 || httpStatus === 403;
}
