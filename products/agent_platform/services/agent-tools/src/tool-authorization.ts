/**
 * Native-tool authorization accessor.
 *
 * The intrinsic approval class is declared at each tool's definition site
 * (`NativeToolSchema.approval`, a REQUIRED field) — so "which tools are gated?"
 * is answered by the tool itself, and an unclassified tool is a COMPILE error,
 * not a runtime-test finding (totality by the type system). This module only
 * exposes the id→class accessor that the runner/authoring layer injects into the
 * approval resolver, which lives in agent-shared and can't import the registry
 * directly (the agent-tools → agent-shared dependency would cycle).
 *
 *   allow   — read-only, or acts only on the agent's own footprint (its memory,
 *             tables, its configured Slack thread). No gate.
 *   approve — reaches outside that footprint (arbitrary URLs, credential linking,
 *             mutating agent/application config). Approval-gated; a spec may
 *             tighten an individual ref, never loosen below this.
 */
import type { NativeApprovalClass } from '@posthog/agent-shared'

import { getNativeTool, hasNativeTool } from './registry'

export type { NativeApprovalClass }

/** Unregistered native id ⇒ gated. Fail closed. */
export const FAIL_CLOSED_NATIVE_APPROVAL: NativeApprovalClass = 'approve'

/** Intrinsic approval class for a native tool id, read from its definition.
 *  Fail closed on an id no registered tool declares. */
export function nativeToolApprovalClass(id: string): NativeApprovalClass {
    return hasNativeTool(id) ? getNativeTool(id).schema.approval : FAIL_CLOSED_NATIVE_APPROVAL
}
