# Webhook Handlers — Agent Instructions

Webhook handlers for all third-party integrations: `auth/` (Clerk), `github/` (GitHub App), and `slack/` (Slack slash commands). Route files are thin HTTP entry points; provider-specific business logic belongs in co-located handler modules such as `github/handlers/*`.

## Critical Rules (Never Violate)

- **Read the raw body before parsing,** via `readVerifiableWebhookBody` (`webhooks/webhook-body.ts`) under the provider's cap, never bare `request.text()`. HMAC providers: read, verify, then `JSON.parse`. SDK-verified providers (Clerk/Svix): keep the SDK flow. Example: `github/webhook-service.ts#validateRequest`.
- **Use timing-safe comparison** (`timingSafeEqual` from `node:crypto`) when comparing HMAC values. See `slack/webhook-utils.ts` for the canonical example.
- **Never leak internal error details** in HTTP responses. Log server-side; return generic `{ message: "Something went wrong", ok: false }` to callers.
- **Call `scheduleLogFlush()`** (from `@/lib/route-utils`) before every return path — success, validation failure, and the catch block. Omitting this drops structured logs when the serverless function freezes. Use `try/finally` when there is a single success exit; use an explicit call before each `return` when there are multiple early-exit paths.
- **Never return 4xx/5xx for unsupported event types.** Providers interpret that as a delivery failure and retry. Return `200 OK` with `ok: true` and one terminal info log carrying `outcome: "unsupported_event"`.
- **Never use nested `withDb()` transaction parameters.** `withDb()` and `withDb.tx()` use `AsyncLocalStorage`; inner calls automatically join the outer transaction. Do not thread a `tx` parameter through handler signatures.

## Route Structure

`route.ts` order: config check → signature verify → dispatch → `try/catch` around the whole handler body. Business logic lives in `handlers/<event>-handler.ts`, not in `route.ts`.

Export `POST` through `withRequestCompleted` (`@/lib/observability/with-request-completed`); receivers have no auth wrapper, so without it no `request_completed` record reaches the `cl-api` monitors.

## GitHub App Event Subscription

Subscribed events are set in GitHub App settings (Permissions & events → Subscribe to events), not in any repo; read them live:

```sh
gh api /apps/closedloop-ai --jq .events        # prod
gh api /apps/closedloop-ai-stage --jq .events  # stage
```

The route handles exactly <!-- handled-events:start -->`installation` · `installation_repositories` · `pull_request` · `check_run` · `deployment_status` · `pull_request_review` · `pull_request_review_comment` · `pull_request_review_thread` · `issue_comment` · `issues` · `projects_v2` · `projects_v2_item` · `push`<!-- handled-events:end --> (kept in sync with `route.ts` and `docs/github-app-setup.md` Step 7 by `scripts/lint/webhook-subscribed-events.test.ts`). `installation*` events need no subscription.

Subscribed-but-unhandled is harmless waste (lands as `outcome: "unsupported_event"`). Handled-but-unsubscribed is a silent outage — compare the list above with the `gh api` output (ignoring `installation*`).

## Auth Patterns

**Unconfigured integration.** Return `200 OK` for auto-disabling providers (GitHub App, Clerk/Svix); `401` for Slack, which is not retried or auto-disabled.

**Signature verification.** Per-provider headers and algorithms: `docs/runbooks/webhook-signature-verification.md`.

**Replay attack prevention.** Reject stale requests when the provider includes a timestamp. Slack: reject requests older than 5 minutes.

## Error Handling

On error: log server-side, return generic `{ message, ok: false }` + `scheduleLogFlush()`. Expected business errors (record not found, etc.) log at `warn`/`info`, return an appropriate response, and never reach the top-level catch.

## Idempotency

Providers retry on timeout or non-2xx. All handlers must be safe to invoke multiple times for the same event:

- **Prefer `upsert()` over `insert()`** to avoid duplicate records on re-delivery.
- **Check current state before writing.** If the target state is already present, skip the write and return `200`.
- **Use `withDb.tx()`** for multi-step updates to prevent partial-completion inconsistency on re-delivery.
- **Never overwrite valid data with error state.** On downstream failure, leave existing records unchanged, log, and return `200`.

## Logging Conventions

Log prefixes: `[webhook/<provider>]` in `route.ts`, `[<handlerFunctionName>]` in handlers. Log key identifiers (event type, entity IDs, correlation IDs) as structured fields, not interpolated strings — this enables log-based metrics in Datadog. Emit one terminal structured `outcome` log per request; no received/validating/processing narration at info. GitHub's exact strings are `[webhook/github] Completed webhook handling` (route) and `[handleCheckRun] Completed check_run webhook handling` (check_run handler).

## Adding a New Webhook Handler

New provider: `<provider>/route.ts` plus `handlers/<event>-handler.ts` (one file per event type, a single named export, dispatched from the `switch` in `route.ts`); register required env vars in `apps/api/env.ts`; write unit tests in `apps/api/__tests__/unit/webhook-<provider>*.test.ts`. Add an `AGENTS.md` (plus a `@AGENTS.md` `CLAUDE.md` shim) in the subdirectory only when the handler carries rules this file does not.

## Tests

Assert the production wiring, not only the helper. A handler test that calls the reconciler directly proves nothing about whether the webhook dispatches it for the intended action set — add caller-level assertions, including the fail-open completion behavior.
