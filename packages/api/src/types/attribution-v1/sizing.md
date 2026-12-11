# Attribution v1 sizing evidence

C51 measures a generated result with 34,104 requests, 73 synthetic Branch recipients and 134-second spacing. Each request has a stable, high-entropy reference, an input class and an allocation. The fixture encodes full request envelopes, caps the layout at 448 logical rows per page, gzips each page at level 6, stores the gzip bodies in SQLite, transfers them locally out of order and verifies the complete lossless digest. A separate retained SQLite database represents keeping every original encoded page as unread. The process cleans up all three temporary databases.

```sh
pnpm -C packages/api build
node packages/api/scripts/measure-attribution-v1.mjs
```

| Requests | Rows | Pages | Plain bytes | Encoded bytes | Largest plain page | Largest encoded page |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 34,104 | 106,234 | 238 | 32,384,401 | 2,272,394 | 154,569 | 9,756 |

Both byte caps count the full envelope. The SQLite sizes were 2,420,736 bytes for the outbox, 2,875,392 for staging and 2,875,392 for retained unread pages in each run.

| Run | Process CPU (ms) | Peak RSS (bytes) | Local transfer and verification (ms) |
| ---: | ---: | ---: | ---: |
| 1 | 7,846 | 908,247,040 | 3,461 |
| 2 | 7,897 | 663,846,912 | 11,942 |
| 3 | 8,399 | 840,581,120 | 8,134 |

Median CPU was 7,897 ms and median transfer and verification was 8,134 ms. Transfer and verification includes SQLite reads and writes, inflation, exact JSON decoding and verifying the complete stage. Wall time and peak memory had substantial spread. The harness holds the full set in one process.

The plan's earlier representative six-class SQLite rehearsal used the same request count. Its daily-only and request-detail inputs measured 8 and 61 pages, 4,083,815 and 31,894,345 plain bytes, 106,950 and 1,460,845 compressed bytes and 118,784 and 1,482,752 bytes per outbox or staging database. Its local pipe transfer through commit took 27–29 ms and 242–247 ms respectively. The layouts, data mix and measured steps differ, so these observations establish neither a latency change nor production capacity. [PLN-2324 sizing evidence](https://app.closedloop.ai/closedloop-ai/documents/PLN-2324)

Integrated measurement remains open for the shipping encoder, PostgreSQL overhead, rated network transfer and concurrent history. The 90-day unread maximum is a retention deadline. This fixture measures the disk cost of retaining one result, with no extrapolation to fleet occupancy.
