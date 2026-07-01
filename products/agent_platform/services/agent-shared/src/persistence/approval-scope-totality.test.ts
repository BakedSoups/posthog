import { describe, expect, it } from 'vitest'

import { ApprovalTypeSchema } from '../spec/spec'
import { effectiveApprovalType } from './approval-store'

/**
 * Approval-authority totality (Coherence).
 *
 * `effectiveApprovalType` decides WHO may clear a gated tool call: `principal`
 * (the end user, weaker gate) or `agent` (the owner via console, stronger gate).
 * Its old form hardcoded `s.type === 'agent' || s.type === 'principal'` and
 * defaulted everything else to `principal` — so adding a third authority to the
 * enum would silently downgrade it to the weakest gate, letting the end user
 * self-approve a call meant for an owner. A fail-open the moment the vocabulary
 * grows.
 *
 * This oracle enumerates `ApprovalTypeSchema.options` — the SAME source that
 * defines the vocabulary — and asserts every concrete authority round-trips. Add
 * a variant to the enum without teaching the resolver to honor it and this goes
 * red. It bites precisely on the "agent adds a feature, reopens the gate" case.
 */
describe('approval-authority totality', () => {
    it('every concrete ApprovalType round-trips (no silent downgrade)', () => {
        // Floor: a totality loop over an empty domain asserts nothing and passes
        // vacuously (the false-green class). Fail loud if the vocabulary projection
        // ever collapses so this oracle can't silently stop enforcing.
        expect(ApprovalTypeSchema.options.length).toBeGreaterThanOrEqual(2)
        for (const type of ApprovalTypeSchema.options) {
            const resolved = effectiveApprovalType({ type, allow_edit: false })
            expect(resolved, `authority "${type}" must resolve to itself, not the default gate`).toBe(type)
        }
    })

    it('a legacy team_admins scope resolves to the owner gate (agent)', () => {
        const legacy = { approvers: ['team_admins'] } as never
        expect(effectiveApprovalType(legacy)).toBe('agent')
    })
})
