import { randomUUID } from "node:crypto";
import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import { outboxRePendFields } from "../sync/durable-outbox.js";
import type { Ledger } from "./session-mesh-delivery-ledger.js";
import {
  assertSessionMeshResponse,
  isItemScopedSessionMeshRejection,
  sessionMeshAbandonedOperationDetail,
} from "./session-mesh-outbox-policy.js";

type OperationMethod = "POST" | "DELETE";

export class SessionMeshOperationQueue {
  private readonly deps: {
    ledger: Ledger;
    persist: () => void;
    now: () => number;
    log: (message: string) => void;
    isDisabled: (sourceKey: string) => boolean;
    request: (
      sourceKey: string,
      endpoint: string,
      body: unknown,
      method: OperationMethod
    ) => Promise<unknown>;
  };

  constructor(deps: SessionMeshOperationQueue["deps"]) {
    this.deps = deps;
  }

  has(sourceKey: string, id: string): boolean {
    return this.deps.ledger.operations.some(
      (item) => item.id === id && item.sourceKey === sourceKey
    );
  }

  enqueue(
    sourceKey: string,
    endpoint: string,
    body: unknown,
    id: string = randomUUID(),
    method: OperationMethod = "POST"
  ): boolean {
    const { ledger } = this.deps;
    if (this.deps.isDisabled(sourceKey)) {
      this.deps.log(
        `Session Mesh declined to queue ${endpoint} for a disabled source`
      );
      return false;
    }
    if (this.has(sourceKey, id)) {
      this.deps.persist();
      return true;
    }
    if (ledger.operations.length >= 2000) {
      throw new Error(
        "Session Mesh delivery queue is full; pending work retained"
      );
    }
    ledger.operations.push({
      id,
      sourceKey,
      path: endpoint,
      method,
      body,
      ...outboxRePendFields(new Date(this.deps.now()).toISOString()),
    });
    this.deps.persist();
    return true;
  }

  async drain(sourceKey: string, onlyId?: string): Promise<Set<string>> {
    const { ledger } = this.deps;
    const abandoned = new Set<string>();
    for (const item of ledger.operations
      .filter(
        (row) =>
          row.sourceKey === sourceKey &&
          row.status === OutboxStatus.Pending &&
          (!onlyId || row.id === onlyId) &&
          !(
            row.nextAttemptAt && Date.parse(row.nextAttemptAt) > this.deps.now()
          )
      )
      .slice(0, 20)) {
      try {
        const response = await this.deps.request(
          sourceKey,
          item.path,
          item.body,
          item.method
        );
        assertSessionMeshResponse(item.path, item.method, response);
        this.remove(item);
      } catch (error) {
        abandoned.add(item.id);
        this.remove(item);
        this.deps.log(
          `Session Mesh abandoned an operation after its one attempt: ${String(error)}`
        );
        this.deps.log(sessionMeshAbandonedOperationDetail(item, error));
        if (
          this.deps.isDisabled(sourceKey) ||
          !isItemScopedSessionMeshRejection(error)
        ) {
          break;
        }
      }
    }
    return abandoned;
  }

  discardDenied(sourceKey: string): void {
    const { ledger } = this.deps;
    const remaining = ledger.operations.filter(
      (row) => row.sourceKey !== sourceKey
    );
    const dropped = ledger.operations.length - remaining.length;
    if (!dropped) {
      return;
    }
    ledger.operations = remaining;
    this.deps.persist();
    this.deps.log(
      `Session Mesh dropped ${dropped} queued operation(s) for a source the cloud reports disabled`
    );
  }

  private remove(item: object): void {
    const { ledger } = this.deps;
    ledger.operations = ledger.operations.filter((row) => row !== item);
    this.deps.persist();
  }
}
