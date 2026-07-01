import { readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

import { GENERATED_ARTIFACTS } from './spec-codegen'

/**
 * Generated-artifact freshness (Coherence — collapse the TS/Python copies to one).
 *
 * Each vocabulary in `GENERATED_ARTIFACTS` is authored once in TS; Django imports
 * the JSON it emits. The only way that bridge rots is if the TS source changes and
 * the JSON isn't regenerated — so this asserts each checked-in file parses to the
 * same data the current TS source produces. Edit a source without regenerating and
 * it goes red, naming the file. Same-tree comparison (TS value vs the JSON it
 * produced), not a cross-language source scrape.
 *
 * Compares parsed data, not raw bytes: what Django consumes is `json.loads`, which
 * is indifferent to the indentation the repo formatter (oxfmt) may re-apply to the
 * checked-in file. `toEqual` keeps array order significant (lifecycle states) while
 * ignoring object key order (registry dict) — matching each value's semantics.
 *
 * Set UPDATE_GENERATED=1 to (re)write the files instead of asserting.
 */
describe('spec generated artifacts', () => {
    // Floor: `it.each([])` registers ZERO tests and the suite passes green with
    // nothing run — a vacuous freshness guard. Assert the registry is populated so
    // an emptied `GENERATED_ARTIFACTS` fails loud instead of silently guarding
    // nothing.
    it('the artifact registry is non-empty (guard is non-vacuous)', () => {
        expect(GENERATED_ARTIFACTS.length).toBeGreaterThanOrEqual(3)
    })

    // Registry↔disk bijection: the freshness check iterates the registry, so a
    // file dropped from GENERATED_ARTIFACTS but still on disk (and still imported
    // by generated.py) would drift undetected. Assert the two sets match exactly.
    it('every generated file on disk is registered, and vice versa (no orphans)', () => {
        const dir = dirname(GENERATED_ARTIFACTS[0].path)
        const onDisk = readdirSync(dir)
            .filter((f) => f.endsWith('.generated.json'))
            .sort()
        const registered = GENERATED_ARTIFACTS.map((a) => basename(a.path)).sort()
        expect(onDisk).toEqual(registered)
    })

    if (process.env.UPDATE_GENERATED) {
        for (const artifact of GENERATED_ARTIFACTS) {
            // Atomic write: an interrupted regen must not leave a half-file that
            // Django then loads at import time (see generated.py `_load`).
            const tmp = `${artifact.path}.tmp`
            writeFileSync(tmp, artifact.content())
            renameSync(tmp, artifact.path)
        }
    }

    it.each(GENERATED_ARTIFACTS.map((a) => [relative(process.cwd(), a.path), a] as const))(
        'checked-in %s matches its TS source (regenerate with UPDATE_GENERATED=1)',
        (_name, artifact) => {
            expect(JSON.parse(readFileSync(artifact.path, 'utf-8'))).toEqual(JSON.parse(artifact.content()))
        }
    )
})
