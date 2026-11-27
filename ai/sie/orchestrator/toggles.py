"""Per request capability switches. Node sends `X-SIE-Disabled: AI-01,AI-04` from the AI services settings (08 §3)."""
from __future__ import annotations

from contextvars import ContextVar

_disabled: ContextVar[frozenset[str]] = ContextVar("sie_disabled", default=frozenset())


def set_disabled(caps: set[str] | frozenset[str]) -> None:
    _disabled.set(frozenset(caps))


def enabled(capability: str) -> bool:
    return capability not in _disabled.get()


def disabled() -> frozenset[str]:
    return _disabled.get()
