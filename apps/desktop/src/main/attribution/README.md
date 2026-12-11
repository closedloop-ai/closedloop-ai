# Attribution sync lane

[`attribution-service.ts`](attribution-service.ts) runs a derived-result ledger
outside the durable outboxes. The ledger keeps the last usable transcript-derived
result per session so it can be offered again after the source disappears.

1. [Delivery](attribution-delivery.ts) records acknowledgement after a verified
   reply for the offered result and generation.
2. [Replay](attribution-replay.ts) opens a store keyed by organization, user and
   target. The service discards its in-memory state when the owner changes or
   the lane stops.
3. A failed or deferred offer leaves its result on disk. Transient failures
   carry a retry deadline and re-drive after it, including after restart.
   A genuinely refused offer uses a bounded attempt budget and remains
   available for a fresh result or generation. A missing negotiation endpoint
   parks after bounded probes and checks again on a fresh lane start.
4. Only a refusal that can be attributed to the item spends its offer budget.
   Transport, authorization, transient HTTP and deployment-skew failures
   keep the budget intact.
