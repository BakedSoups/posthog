/**
 * Tool-authorization chokepoint (Coherence tier-1 enshrinement E1).
 *
 * One function resolves the effective approval level for any spec `ToolRef`,
 * discriminating over EVERY `kind` with a final `assertNever`. Adding a new tool
 * lane to `ToolRefSchema` becomes a *compile error* here until it is explicitly
 * gated — the "did we handle every kind?" question is answered by the type
 * system, not by the next reviewer.
 *
 * The native intrinsic class is injected (the classification table lives in
 * `agent-tools`, which depends on `agent-shared`, so it cannot be imported here
 * without a cycle). The runner/authoring layer passes `nativeToolApprovalClass`.
 *
 * MCP-sourced tools are NOT `ToolRef`s — they arrive from opened MCP clients and
 * are gated by `effectiveToolLevel` (mcp-tool-lookup). This resolver covers the
 * three in-spec lanes; the MCP lane is the fourth, gated by its own function.
 */
import type { NativeApprovalClass, ToolApprovalLevel, ToolRef } from './spec'

/** Exhaustiveness guard — unreachable at runtime; a compile error if a `ToolRef`
 *  kind is added without a branch above. */
function assertNever(x: never): never {
    throw new Error(`unhandled ToolRef kind: ${JSON.stringify(x)}`)
}

export interface ResolveToolApprovalDeps {
    /** Intrinsic approval class for a native tool id (fail-closed on unknown). */
    nativeApprovalClass: (id: string) => NativeApprovalClass
}

/**
 * Effective approval level for an in-spec tool ref. Fail closed: an author may
 * tighten (e.g. force `approve` on a read-only tool) but never loosen a tool
 * below its intrinsic class.
 */
export function resolveToolRefApprovalLevel(ref: ToolRef, deps: ResolveToolApprovalDeps): ToolApprovalLevel {
    switch (ref.kind) {
        case 'native': {
            const intrinsic = deps.nativeApprovalClass(ref.id)
            // Author may escalate (requires_approval) but not de-escalate below intrinsic.
            return intrinsic === 'approve' || ref.requires_approval ? 'approve' : 'allow'
        }
        case 'custom':
            // Custom (sandbox) tools run author code; the author's ref carries the
            // policy. Default in the schema is `requires_approval: false`, so the
            // gate is the author's explicit choice here.
            return ref.requires_approval ? 'approve' : 'allow'
        case 'client':
            // Client tools have no approval field in the spec today. Fail closed
            // rather than silently allow — this is the present gap the proposal
            // names; making it explicit here is the first step to closing it.
            return 'approve'
        default:
            return assertNever(ref)
    }
}
