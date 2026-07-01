import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

/**
 * Connection-bearer chokepoint totality (Coherence tier-1, no-second-reader).
 *
 * The IDOR boundary is owner-scoping in `PgMcpConnectionStore.resolve` — a
 * connection's stored credential is only fetched WHERE the installation belongs
 * to the spec author. That boundary is only COMPLETE if `resolve` is the *sole*
 * code path that reads a connection's `sensitive_configuration` (the column the
 * bearer is decrypted from). A new reader anywhere else could mint a bearer
 * without the owner check, silently routing around the chokepoint.
 *
 * This oracle enumerates the agent-shared source and fails the build if any
 * non-test file other than the connection store references that column — turning
 * "did we find every place a connection credential is read?" into a checked
 * invariant instead of a hope.
 */
const SRC_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ALLOWED = ['runtime/mcp-connection-store.ts']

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

describe('connection-bearer chokepoint (no second reader)', () => {
    it('reads of sensitive_configuration are confined to the owner-scoped store', () => {
        expect(nonTestSourcesReferencing('sensitive_configuration')).toEqual(ALLOWED)
    })
})
