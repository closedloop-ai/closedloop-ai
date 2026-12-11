import { memoizeAttributionEvidenceGate } from "@/lib/attribution-evidence-gate-scope";
import type {
  recordOperationReceipt as RecordOperationReceipt,
  recordOperationReceipts as RecordOperationReceipts,
  recordRejectedOperationReceipt as RecordRejectedOperationReceipt,
} from "@/lib/operation-receipts/operation-receipt-writer";

export const receiptRouteState: {
  context: unknown;
  scheduled: Promise<unknown>[];
  failReceiptInsert: boolean;
  forcedFailures: number;
  failRejectedReceiptInsert: boolean;
  forcedRejectedFailures: number;
  attributionFlagOn: boolean;
  attributionFlagEvaluations: number;
} = {
  context: null,
  scheduled: [],
  failReceiptInsert: false,
  forcedFailures: 0,
  failRejectedReceiptInsert: false,
  forcedRejectedFailures: 0,
  attributionFlagOn: true,
  attributionFlagEvaluations: 0,
};

export function receiptRouteAuthMock() {
  return {
    withAnyAuth:
      (handler: (...args: unknown[]) => Promise<Response>) =>
      (request: Request, context?: { params: Promise<unknown> }) =>
        handler(receiptRouteState.context, request, context?.params),
  };
}

export function receiptRouteWaitUntilMock() {
  return {
    waitUntil: (work: Promise<unknown>) => {
      receiptRouteState.scheduled.push(work);
    },
  };
}

export function failingReceiptWriterMock<
  T extends {
    recordOperationReceipt: typeof RecordOperationReceipt;
    recordOperationReceipts: typeof RecordOperationReceipts;
    recordRejectedOperationReceipt: typeof RecordRejectedOperationReceipt;
  },
>(actual: T): T {
  return {
    ...actual,
    recordRejectedOperationReceipt: async (
      params: Parameters<typeof RecordRejectedOperationReceipt>[0]
    ) => {
      if (receiptRouteState.failRejectedReceiptInsert && params.request) {
        receiptRouteState.forcedRejectedFailures += 1;
        throw new Error("forced rejected-receipt insert failure");
      }
      return await actual.recordRejectedOperationReceipt(params);
    },
    recordOperationReceipt: async (
      params: Parameters<typeof RecordOperationReceipt>[0]
    ) => {
      if (receiptRouteState.failReceiptInsert && params.request) {
        receiptRouteState.forcedFailures += 1;
        await params.tx.$queryRaw`SELECT 1 / 0`;
      }
      return actual.recordOperationReceipt(params);
    },
    recordOperationReceipts: async (
      params: Parameters<typeof RecordOperationReceipts>[0]
    ) => {
      if (receiptRouteState.failReceiptInsert && params.request) {
        receiptRouteState.forcedFailures += 1;
        await params.tx.$queryRaw`SELECT 1 / 0`;
      }
      return actual.recordOperationReceipts(params);
    },
  };
}

export function receiptRouteFlagMock<
  T extends {
    isAttributionEvidenceEnabledForOrganization: (
      organizationId: string
    ) => Promise<boolean>;
    evaluateAttributionEvidenceForOrganization: (
      organizationId: string
    ) => Promise<boolean | null>;
    readAttributionEvidenceForRequest: (
      organizationId: string
    ) => Promise<void>;
  },
>(actual: T): T {
  const evaluate = (organizationId: string) =>
    memoizeAttributionEvidenceGate(organizationId, () => {
      receiptRouteState.attributionFlagEvaluations += 1;
      return Promise.resolve(receiptRouteState.attributionFlagOn);
    });
  return {
    ...actual,
    isAttributionEvidenceEnabledForOrganization: async (
      organizationId: string
    ) => (await evaluate(organizationId)) === true,
    evaluateAttributionEvidenceForOrganization: evaluate,
    readAttributionEvidenceForRequest: async (organizationId: string) => {
      await evaluate(organizationId);
    },
  };
}
