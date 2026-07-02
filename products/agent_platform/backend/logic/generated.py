"""Loaders for TS-emitted spec vocabularies.

The values here are authored on the node side (`services/agent-shared/src/spec/`)
and emitted as checked-in JSON by `spec-codegen.ts`; Django imports them instead of
re-authoring the same lists and keeping them in lockstep by hand. Do not edit the
`*.generated.json` files directly — regenerate after changing the TS source:

    UPDATE_GENERATED=1 npx vitest run src/spec/spec-codegen.test.ts
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from django.core.exceptions import ImproperlyConfigured

_DIR = Path(__file__).parent


def _load(name: str, expected: type) -> Any:
    # Runs at model-import time (django.setup()), so a missing/corrupt/non-UTF-8
    # artifact would otherwise fail every process with a cryptic traceback. Fail
    # closed but legibly, and read UTF-8 explicitly (the trigger-secret registry
    # contains `→`, which a C/POSIX-locale default decode would choke on).
    path = _DIR / name
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise ImproperlyConfigured(
            f"agent_platform: generated vocabulary '{name}' is missing or corrupt ({e}). "
            "Regenerate with: UPDATE_GENERATED=1 npx vitest run src/spec/spec-codegen.test.ts"
        ) from e
    # Fail closed on a syntactically-valid but wrong-container artifact so it
    # surfaces here by name — e.g. a `trigger_routes` that parsed to a list would
    # otherwise pass and only blow up later as an AttributeError on `.get()` deep
    # in the promote path. Each caller declares the container it consumes.
    if not isinstance(value, expected):
        raise ImproperlyConfigured(
            f"agent_platform: generated vocabulary '{name}' has unexpected shape "
            f"{type(value).__name__}, expected {expected.__name__}"
        )
    return value


# Per-trigger-type required secrets (source: trigger-secrets.ts).
TRIGGER_REQUIRED_SECRETS: dict[str, list[dict[str, Any]]] = _load("trigger_required_secrets.generated.json", dict)

# Per-trigger-type ingress route catalogue — `{route_name: path}` per trigger
# type, `{}` for triggers with no inbound HTTP route (cron). Source:
# trigger-routes.ts, imported by agent-ingress's trigger modules too, so this
# and the ingress route definitions cannot drift.
TRIGGER_ROUTES: dict[str, dict[str, str]] = _load("trigger_routes.generated.json", dict)

# Lifecycle states the runner writes to `agent_tool_approval_request.state`
# (source: approval-store.ts `APPROVAL_REQUEST_STATES`). Consumed by the DRF
# serializer choices and the model's DB CheckConstraint.
APPROVAL_REQUEST_STATES: list[str] = _load("approval_request_states.generated.json", list)

# Why the model stopped an assistant turn (source: spec.ts `ASSISTANT_STOP_REASONS`).
# Consumed by the assistant-message serializer's `stopReason` choices.
ASSISTANT_STOP_REASONS: list[str] = _load("assistant_stop_reasons.generated.json", list)
