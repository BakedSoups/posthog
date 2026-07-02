/**
 * Single-sourced runner ↔ ai-gateway wire contract.
 *
 * Every ai-gateway caller — the read-side usage/wallet client
 * (`gateway-client.ts`), the model catalog (`gateway-catalog.ts`), and the
 * runner's dispatch path (agent-runner's `ai-gateway-model.ts` +
 * `driver.ts`) — has to agree on three facts about the wire. Each one shipped
 * as a production bug when a caller re-derived it independently instead of
 * sharing it:
 *
 *   - auth shape: the gateway reads only `Authorization: Bearer <token>`, but
 *     pi-ai's anthropic-messages shape otherwise sends the key as
 *     `x-api-key` with no `Authorization` header, so it 401'd at the gateway.
 *   - settlement id: the gateway mints its own request id server-side and
 *     returns it in a response header; a caller that keys the settled-cost
 *     lookup on its own client-chosen id (e.g. an Idempotency-Key) 404s
 *     forever because that id never lands in the gateway's ledger.
 *   - cost provenance: pi-ai's client-side cost estimate must never reach
 *     analytics as if it were billed cost — only a figure parsed out of a
 *     `/v1/usage/{id}` response is real.
 *
 * This module is the one place those three facts live, as data/functions
 * rather than literals repeated at each call site.
 */

import type { GatewayUsage } from './gateway-client'

/**
 * Every gateway HTTP surface (dispatch, `/usage`, `/wallet`, `/models`)
 * authenticates the same way, regardless of what a given provider's own wire
 * shape otherwise sends. Callers should build the auth header through this
 * function rather than writing `Bearer ${token}` inline, so a future
 * provider shape can't reintroduce the `x-api-key` 401.
 */
export function gatewayAuthHeader(token: string): { Authorization: string } {
    return { Authorization: `Bearer ${token}` }
}

/**
 * Response header the gateway stamps with its own server-minted settlement
 * id on every dispatch response. This is never the caller's own
 * Idempotency-Key or request-scoped nonce — the gateway mints its own id
 * specifically so a client can't collapse two separate debits by reusing an
 * id it chose. Both the dispatch side (reads this header off the response)
 * and the settled-cost lookup (keys `GET /v1/usage/{id}` off the value read
 * here) import this constant so they can't drift onto two different ideas of
 * "the request id".
 */
export const GATEWAY_REQUEST_ID_HEADER = 'x-request-id'

/**
 * Charset a gateway settlement id is allowed to contain before it's
 * interpolated into the `GET /v1/usage/{id}` path — a request that carries the
 * gateway auth bearer. The id is server-minted, so this is defense-in-depth,
 * not input trust: an id with a `/`, `?`, whitespace or control char (a
 * misbehaving gateway, a proxy that rewrote the header) must not be able to
 * reshape that authed URL. Anything outside this is treated as "no id".
 */
const GATEWAY_REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]+$/

/**
 * Pull the gateway's settlement id off a dispatch response's headers.
 * Returns `undefined` when the gateway didn't stamp one (misroute, header
 * stripped by an intermediary) or stamped one that fails the safe-charset
 * check — callers must treat that as "skip the settled-cost fetch for this
 * turn", never fall back to a locally-chosen id.
 */
export function extractGatewayRequestId(headers: Record<string, string | undefined>): string | undefined {
    const id = headers[GATEWAY_REQUEST_ID_HEADER]
    return id && GATEWAY_REQUEST_ID_PATTERN.test(id) ? id : undefined
}

/**
 * Path for the settled-usage lookup. Takes the id read via
 * `extractGatewayRequestId` — never a client-chosen id — so the dispatch
 * side and the lookup side build the same URL from the same value instead of
 * two independently-typed path templates.
 */
export function gatewayUsagePath(requestId: string): string {
    return `/usage/${requestId}`
}

/**
 * A cost figure that is provably gateway-settled — the only kind of cost
 * this codebase is allowed to report as billed. The `source: 'gateway'`
 * literal exists so a pi-ai / provider-SDK cost estimate can't be assigned
 * into a slot typed as `GatewaySettledCost` without a type error. The only
 * legitimate way to produce one is `gatewaySettledCost` below, which parses
 * an actual `GET /v1/usage/{id}` response.
 */
export interface GatewaySettledCost {
    readonly source: 'gateway'
    readonly usd: number
}

/**
 * Parse a settled-usage response into a provenance-tagged cost. Returns
 * `null` when the wire value is absent, blank, non-numeric, or negative —
 * callers already treat a failed/empty usage fetch as "this turn's cost stays
 * unknown", never as "fall back to an estimate". Blank is called out because
 * `Number('') === 0`: without the guard an empty `cost_usd` would settle as a
 * real $0 billed rather than an unknown. A negative cost isn't a settlement
 * this pipeline models (analytics reports spend, not credits), so it's dropped
 * to unknown too.
 */
export function gatewaySettledCost(usage: Pick<GatewayUsage, 'cost_usd'>): GatewaySettledCost | null {
    if (typeof usage.cost_usd === 'string' && usage.cost_usd.trim() === '') {
        return null
    }
    const usd = Number(usage.cost_usd)
    return Number.isFinite(usd) && usd >= 0 ? { source: 'gateway', usd } : null
}

/**
 * The single point that decides whether a cost figure is allowed to reach
 * analytics. Throws on anything that isn't `source: 'gateway'` with a finite,
 * non-negative `usd` — including a plausible-looking object that bypassed the
 * type system via a cast — so the pi-estimate-leak bug class can't come back
 * through an `as GatewaySettledCost`. Negative is rejected because analytics
 * reports spend, not credits; a `-5` reaching `$ai_total_cost_usd` would
 * under-count the real bill. Callers (the analytics sinks) catch around this
 * the same way they already catch-and-log capture failures, so a rejected
 * event is dropped, not fatal to the whole batch.
 */
export function assertGatewayProvenance(cost: { source?: unknown; usd?: unknown }): GatewaySettledCost {
    if (cost.source !== 'gateway' || typeof cost.usd !== 'number' || !Number.isFinite(cost.usd) || cost.usd < 0) {
        throw new Error(`gateway-wire: refusing non-gateway cost provenance (source=${String(cost.source)})`)
    }
    return { source: 'gateway', usd: cost.usd }
}
