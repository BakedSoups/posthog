import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { APPROVAL_REQUEST_STATES } from '../persistence/approval-store'
import { ASSISTANT_STOP_REASONS } from './spec'
import { TRIGGER_ROUTES } from './trigger-routes'
import { TRIGGER_REQUIRED_SECRETS } from './trigger-secrets'

/**
 * Cross-language bridge for spec vocabularies that Django needs as data.
 *
 * Each entry here is a value authored once on the TS side (a typed registry or a
 * `Record<Enum, …>` / `as const` tuple — total by construction) that Django would
 * otherwise re-author and keep in lockstep by convention. That cross-language
 * duplication is the project's core drift hazard (the roach motel): a fix on one
 * side doesn't propagate and no compiler spans the two languages. Instead, TS
 * *emits* each value as a checked-in JSON that Python *imports* — one source, one
 * derived artifact, no parity to assert. Django already made this move for the
 * agent-spec schema; this scales it to the rest.
 *
 * Adding a vocabulary is one entry in `GENERATED_ARTIFACTS`. Freshness is guarded
 * by `spec-codegen.test.ts` (same-tree: TS value vs the JSON it produced, not a
 * cross-language source scrape). Regenerate after editing any source:
 *
 *   UPDATE_GENERATED=1 npx vitest run src/spec/spec-codegen.test.ts
 */

export interface GeneratedArtifact {
    /** Absolute path of the emitted file — in the Django tree next to its Python
     *  consumer, mirroring how generated frontend types live under `frontend/generated/`. */
    path: string
    /** Canonical bytes: 4-space indent + trailing newline to match oxfmt (the repo
     *  JSON formatter), so the committed file survives lint-staged untouched and the
     *  byte-for-byte freshness comparison stays meaningful. */
    content: () => string
}

const backendLogic = (name: string): string =>
    join(dirname(fileURLToPath(import.meta.url)), '../../../../backend/logic', name)

const asJson = (value: unknown): string => `${JSON.stringify(value, null, 4)}\n`

export const GENERATED_ARTIFACTS: GeneratedArtifact[] = [
    {
        path: backendLogic('trigger_required_secrets.generated.json'),
        content: () => asJson(TRIGGER_REQUIRED_SECRETS),
    },
    {
        path: backendLogic('trigger_routes.generated.json'),
        content: () => asJson(TRIGGER_ROUTES),
    },
    {
        path: backendLogic('approval_request_states.generated.json'),
        content: () => asJson(APPROVAL_REQUEST_STATES),
    },
    {
        path: backendLogic('assistant_stop_reasons.generated.json'),
        content: () => asJson(ASSISTANT_STOP_REASONS),
    },
]
