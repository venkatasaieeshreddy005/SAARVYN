"""Capability registry, fallback chain and explanation builder."""
from __future__ import annotations

import time
from collections.abc import Callable
from typing import Any

from sie.orchestrator.toggles import enabled

CAPABILITIES: dict[str, dict[str, Any]] = {
    "AI-01": {"name": "Parcel demand forecasting", "kind": "ML"},
    "AI-02": {"name": "Service time prediction", "kind": "ML"},
    "AI-03": {"name": "Travel time prediction", "kind": "ML"},
    "AI-04": {"name": "Delivery failure risk", "kind": "ML"},
    "AI-05": {"name": "Workforce requirement and no show", "kind": "ML"},
    "AI-06": {"name": "Return volume prediction", "kind": "ML"},
    "AI-07": {"name": "Dynamic slot capacity", "kind": "OPT", "version": "cpsat-v1"},
    "AI-08": {"name": "Agent assignment", "kind": "OPT", "version": "cpsat-v1"},
    "AI-09": {"name": "Multi stop route optimisation", "kind": "OPT", "version": "vrptw-gls-v1"},
    "AI-10": {"name": "Parcel consolidation", "kind": "RULE", "version": "rules-v1"},
    "AI-11": {"name": "Warehouse capacity planning", "kind": "RULE", "version": "rules-v1"},
    "AI-12": {"name": "Return pickup optimisation", "kind": "OPT", "version": "vrptw-gls-v1"},
    "AI-13": {"name": "Shift optimisation", "kind": "OPT", "version": "cpsat-v1"},
    "AI-14": {"name": "Ops Copilot", "kind": "LLM"},
    "AI-15": {"name": "Business Advisor", "kind": "LLM"},
    "AI-16": {"name": "Branch performance intelligence", "kind": "RULE", "version": "rules-v1"},
    "AI-17": {"name": "Cost optimisation", "kind": "RULE", "version": "rules-v1"},
    "AI-18": {"name": "Anomaly detection", "kind": "ML"},
    "AI-19": {"name": "SLA risk monitoring", "kind": "RULE", "version": "rules-v1"},
    "AI-20": {"name": "City digital twin", "kind": "SIM", "version": "simpy-v1"},
    "AI-21": {"name": "Support assistance", "kind": "RULE", "version": "rules-v1"},
    "AI-22": {"name": "Delivery exception recommendations", "kind": "RULE", "version": "rules-v1"},
    "AI-23": {"name": "Return workflow recommendations", "kind": "RULE", "version": "rules-v1"},
    "AI-24": {"name": "Partner integration monitoring", "kind": "RULE", "version": "rules-v1"},
    "AI-25": {"name": "Automated operational reporting", "kind": "RULE", "version": "rules-v1"},
}


class Run:
    """Collects model versions and fallback flags while a capability executes."""

    def __init__(self) -> None:
        self.started = time.perf_counter()
        self.versions: dict[str, str] = {}
        self.fallback = False

    def use(self, capability: str, version: str | None, fallback: bool) -> None:
        if version:
            self.versions[capability] = version
        elif not fallback and capability in CAPABILITIES and CAPABILITIES[capability].get("version"):
            self.versions[capability] = CAPABILITIES[capability]["version"]
        if fallback:
            self.versions[capability] = "fallback"
            self.fallback = True

    def envelope(self, decision: dict[str, Any], explanation: str) -> dict[str, Any]:
        return {"decision": decision, "modelVersions": self.versions, "fallbackUsed": self.fallback, "explanation": explanation,
                "latencyMs": round((time.perf_counter() - self.started) * 1000, 1)}


def with_fallback(run: Run, capability: str, primary: Callable[[], Any], fallback: Callable[[], Any]) -> Any:
    """Runs the optimiser unless switched off; on any error the rule based fallback runs."""
    if enabled(capability):
        try:
            out = primary()
            run.use(capability, CAPABILITIES[capability].get("version"), False)
            return out
        except Exception:
            pass
    run.use(capability, None, True)
    return fallback()
