import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { AgentSpecSchema } from './spec'

/**
 * Tenant-array bounds totality (Coherence).
 *
 * Every top-level array in the agent spec is author-controlled and flows into a
 * loop/query at freeze/promote/run — an unbounded one is a resource lever (the
 * confirmed case: `identity_providers` fanning out into per-entry OAuthApplication
 * creation + org-row locks at promote). The convention "cap tenant arrays" was
 * applied to `mcps` alone and forgotten on five siblings. This oracle reads the
 * schema's OWN JSON-Schema projection and fails if any top-level array lacks
 * `maxItems` — closing the class so a new array can't ship unbounded.
 *
 * Totality note (why this shape): a naive `p.type === 'array'` filter is a
 * false-green trap — a top-level `z.array().nullable()` projects to
 * `{ anyOf: [{ type: 'array', … }, { type: 'null' }] }` (no top-level `type`), and
 * a reused schema projects to `{ $ref: '#/$defs/…' }`; both would be silently
 * skipped, letting a future nullable/union array ship unbounded AND green. So we
 * (a) resolve `$ref` and walk `anyOf`/`oneOf`/`allOf` to find EVERY array
 * subschema, and (b) assert a FLOOR on how many array fields we found — if the
 * projection shape ever changes so we detect fewer, the floor goes red instead of
 * the oracle passing vacuously.
 */

type JsonSchema = {
    type?: string | string[]
    items?: unknown
    maxItems?: number
    $ref?: string
    anyOf?: JsonSchema[]
    oneOf?: JsonSchema[]
    allOf?: JsonSchema[]
    properties?: Record<string, JsonSchema>
    $defs?: Record<string, JsonSchema>
}

/** Every array-typed subschema reachable from `node` (through $ref + combinators). */
function arraySchemasIn(
    node: JsonSchema | undefined,
    defs: Record<string, JsonSchema>,
    seen = new Set<string>()
): JsonSchema[] {
    if (!node) {
        return []
    }
    if (node.$ref) {
        const name = node.$ref.replace('#/$defs/', '')
        if (seen.has(name)) {
            return []
        }
        seen.add(name)
        return arraySchemasIn(defs[name], defs, seen)
    }
    const out: JsonSchema[] = []
    // `type` is usually the string 'array', but a nullable array can also project
    // to `{ type: ['array', 'null'], … }` (type-as-array). Handle both.
    const isArrayType = node.type === 'array' || (Array.isArray(node.type) && (node.type as string[]).includes('array'))
    if (isArrayType) {
        out.push(node)
    }
    for (const branch of [...(node.anyOf ?? []), ...(node.oneOf ?? []), ...(node.allOf ?? [])]) {
        out.push(...arraySchemasIn(branch, defs, seen))
    }
    return out
}

const EXPECTED_MIN_ARRAY_FIELDS = 6 // triggers, tools, mcps, skills, identity_providers, secrets

describe('agent spec tenant-array bounds', () => {
    it('every top-level array field is bounded (maxItems), and we still detect them all', () => {
        const js = z.toJSONSchema(AgentSpecSchema, { io: 'input', unrepresentable: 'any' }) as JsonSchema
        const props = js.properties ?? {}
        const defs = js.$defs ?? {}

        const arrayFields: string[] = []
        const unbounded: string[] = []
        for (const [name, schema] of Object.entries(props)) {
            const arrays = arraySchemasIn(schema, defs)
            if (arrays.length === 0) {
                continue
            }
            arrayFields.push(name)
            if (arrays.some((a) => typeof a.maxItems !== 'number')) {
                unbounded.push(name)
            }
        }

        expect(unbounded, `unbounded tenant arrays — add .max(): ${unbounded.join(', ')}`).toEqual([])
        // Floor: if the projection ever stops surfacing the known arrays, fail loud
        // rather than pass vacuously (the false-green this oracle exists to prevent).
        expect(
            arrayFields.length,
            `only detected ${arrayFields.length} array fields (${arrayFields.join(', ')}); projection shape may have changed`
        ).toBeGreaterThanOrEqual(EXPECTED_MIN_ARRAY_FIELDS)
    })
})
