/**
 * Per-trigger-type ingress route catalogue. Single source of truth shared
 * between:
 *
 *   - **agent-ingress** — each `services/agent-ingress/src/triggers/<type>.ts`
 *     module imports its `path:` values from here instead of restating the
 *     literal string, so the route definition and the catalogue can't drift.
 *   - **Django** (`backend/presentation/views.py` `_build_preview_endpoints`)
 *     — via the generated `TRIGGER_ROUTES` import — builds the preview-token
 *     response's per-trigger URLs without grepping the ingress source.
 *
 * `cron` maps to `{}`: cron triggers fire from the janitor's scheduler on a
 * schedule, not from an inbound HTTP request, so there is no ingress route to
 * advertise. `Record<TriggerType, …>` is total by construction — adding a
 * trigger type to `spec.ts` without a matching entry here fails to compile.
 */

import type { TriggerType } from './spec'

export const TRIGGER_ROUTES: Record<TriggerType, Record<string, string>> = {
    chat: {
        run: '/run',
        send: '/send',
        cancel: '/cancel',
        listen: '/listen',
        client_tool_result: '/client_tool_result',
    },
    slack: {
        events: '/slack/events',
        interactivity: '/slack/interactivity',
    },
    cron: {},
    webhook: {
        post: '/webhook',
    },
    mcp: {
        rpc: '/mcp',
        stream: '/mcp/stream',
        connect_info: '/mcp/connect-info',
    },
}
