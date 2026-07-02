"""Meta-check: guards must actually be invoked by CI.

A green oracle proves nothing if CI never runs it. The TS freshness test welds
each `*.generated.json` to its TS source, but it only runs when the `ci-agents`
workflow triggers — and that workflow's path filter excluded `backend/logic/`,
where the artifacts live, so a JSON-only edit shipped drift green (found in
review). This test fails if any checked-in generated artifact is not covered by
the workflow's path filter, so the enforcement-is-invoked gap can't reopen.

It runs under the backend CI job (triggers on `backend/**`), which is exactly
the surface the freshness guard was blind to.
"""

from __future__ import annotations

import fnmatch
from pathlib import Path
from typing import Any

import yaml

_REPO_ROOT = Path(__file__).resolve().parents[4]
_CI_AGENTS = _REPO_ROOT / ".github" / "workflows" / "ci-agents.yml"
_GENERATED_DIR = Path(__file__).resolve().parent.parent / "logic"

# The generated artifacts that must exist and be CI-covered. Named rather than
# counted so a path break or a dropped artifact reds by name instead of a bare
# `len() >= N` that silently tracks the current count. Add a new artifact here
# when you generate one — the coverage loop below then also enforces its CI
# filter membership.
_EXPECTED_ARTIFACTS = {
    "approval_request_states.generated.json",
    "assistant_stop_reasons.generated.json",
    "trigger_required_secrets.generated.json",
    "trigger_routes.generated.json",
}


def _glob_match(path: str, pattern: str) -> bool:
    # Path-glob semantics matching the CI gate (dorny/paths-filter → picomatch):
    # `*` matches within a single path segment (never crosses `/`), `**` matches
    # zero or more whole segments. Python's `fnmatch` alone gets this wrong (its
    # `*` crosses `/`), which would let this meta-guard greenlight a `**` filter
    # pattern the real gate wouldn't match.
    p_segs = path.split("/")
    pat_segs = pattern.split("/")

    def match(pi: int, si: int) -> bool:
        if pi == len(pat_segs):
            return si == len(p_segs)
        if pat_segs[pi] == "**":
            return any(match(pi + 1, k) for k in range(si, len(p_segs) + 1))
        if si == len(p_segs):
            return False
        if fnmatch.fnmatch(p_segs[si], pat_segs[pi]):
            return match(pi + 1, si + 1)
        return False

    return match(0, 0)


def _agents_filter_patterns() -> list[str]:
    workflow = yaml.safe_load(_CI_AGENTS.read_text(encoding="utf-8"))
    for job in (workflow.get("jobs") or {}).values():
        for step in job.get("steps") or []:
            with_block: dict[str, Any] = step.get("with") or {}
            raw = with_block.get("filters")
            if not isinstance(raw, str):
                continue
            parsed = yaml.safe_load(raw) or {}
            agents = parsed.get("agents")
            if isinstance(agents, list):
                return [p for p in agents if isinstance(p, str)]
    raise AssertionError("could not find the `agents` path filter in ci-agents.yml")


def test_ci_agents_filter_covers_every_generated_artifact() -> None:
    patterns = _agents_filter_patterns()
    generated = sorted(p.name for p in _GENERATED_DIR.glob("*.generated.json"))
    missing = _EXPECTED_ARTIFACTS - set(generated)
    assert not missing, f"expected generated artifacts absent (path change or deletion?): {sorted(missing)}"

    for name in generated:
        rel = f"products/agent_platform/backend/logic/{name}"
        covered = any(_glob_match(rel, pattern) for pattern in patterns)
        assert covered, (
            f"{rel} is not covered by the ci-agents path filter, so an edit to it "
            f"would not re-run the freshness guard. Add its directory to the `agents` "
            f"filter in .github/workflows/ci-agents.yml."
        )
