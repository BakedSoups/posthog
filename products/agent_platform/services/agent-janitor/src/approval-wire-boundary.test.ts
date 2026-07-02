import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * approval-wire-consumption chokepoint (Coherence, no-second-writer).
 *
 * Every janitor route that returns an approval row (`GET /approvals`,
 * `GET /fleet/approvals`, `GET /approvals/:id`) must go through the shared
 * `serializeApprovalRequest` — the single function that resolves
 * `approver_scope.type` via `effectiveApprovalType` (see agent-shared's
 * `Persistence.spec.md`, "approval-wire-resolved"). A hand-rolled response
 * that reconstructs the wire shape itself would have to read
 * `approver_scope` directly and ship it unresolved, reintroducing the
 * undefined-type regression that boundary exists to prevent.
 *
 * This oracle enumerates the janitor's own source and fails the build if any
 * non-test file references `approver_scope` — the field a hand-rolled
 * response would have to touch instead of calling the shared serializer.
 */
const SRC_ROOT = dirname(fileURLToPath(import.meta.url))
const ALLOWED: string[] = []

function nonTestSourcesReferencing(token: string): string[] {
    const out: string[] = []
    const walk = (dir: string): void => {
        for (const name of readdirSync(dir)) {
            const p = join(dir, name)
            if (statSync(p).isDirectory()) {
                walk(p)
                continue
            }
            if (!p.endsWith('.ts') || p.endsWith('.test.ts')) {
                continue
            }
            if (readFileSync(p, 'utf-8').includes(token)) {
                out.push(relative(SRC_ROOT, p))
            }
        }
    }
    walk(SRC_ROOT)
    return out.sort()
}

describe('approval wire chokepoint (single serializer)', () => {
    it('approval routes never bypass the shared serializer', () => {
        expect(nonTestSourcesReferencing('approver_scope')).toEqual(ALLOWED)
    })
})
