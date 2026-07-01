/**
 * Session-state reaper classification (Coherence tier-2, O3).
 *
 * Every session state must have *something* that can move it forward even if the
 * process holding it dies — otherwise a session can wedge with nothing to unstick
 * it. This table names the reaper for every `SessionState`, keyed by the union
 * type so a NEW state cannot be added without classifying its reaper (compile-time
 * totality — the real guarantee here).
 *
 * What the oracle (`session-state-reaper.test.ts`) proves: (1) the classification
 * is cross-consistent with `queue.ts`'s `LIVE_SESSION_STATES` — a state the queue
 * considers live (actively worked) must have a forward path here, never `final`;
 * and (2) the `final` set is exactly the lifecycle-final states. What it does NOT
 * prove: that the sweep/worker actually execute those transitions at runtime —
 * that lives in the e2e harness, not a unit oracle. (This is deliberately scoped:
 * the table is a map; the territory is the sweep.)
 *
 * `final` is distinct from `queue.ts`'s notion of "terminal" (= not live):
 * `completed` is NOT live (no worker holds it) yet NOT `final` (the sweep closes
 * it), so it is classified `sweep-closes`.
 *
 *   final           — no reaper needed; a lifecycle-final state (closed/cancelled/failed).
 *   worker-claims   — a runner Worker claims it off the queue and advances it.
 *   sweep-requeues  — the janitor sweep re-queues it if the worker died holding it
 *                     (stuck `running` past STUCK_RUNNING_MS → back to `queued`).
 *   sweep-closes    — the janitor sweep advances it to a final state when idle
 *                     (open `completed` past the auto-close floor → `closed`).
 */
import type { SessionState } from '../spec/spec'

export type ReaperKind = 'final' | 'worker-claims' | 'sweep-requeues' | 'sweep-closes'

export const SESSION_STATE_REAPER: Record<SessionState, ReaperKind> = {
    queued: 'worker-claims',
    running: 'sweep-requeues',
    completed: 'sweep-closes',
    closed: 'final',
    cancelled: 'final',
    failed: 'final',
}

export function isFinalSessionState(s: SessionState): boolean {
    return SESSION_STATE_REAPER[s] === 'final'
}
