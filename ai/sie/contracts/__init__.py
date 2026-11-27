"""Pydantic models mirroring packages/shared/contracts/*.json (exported from Zod)."""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

WindowId = Literal["W1", "W2", "W3", "W4"]
ParcelClass = Literal["S", "M", "L"]


class Geo(BaseModel):
    lat: float
    lng: float


class SnapshotParcel(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    id: str
    pin: str
    lat: float
    lng: float
    cls: ParcelClass = Field(alias="class")
    units: int
    promisedBy: str
    status: str
    window: WindowId | None = None
    prefWindows: list[WindowId] = []
    arrivalProb: float | None = None
    attempts: int = 0
    codAmount: int = 0
    fragile: bool = False
    customerId: str | None = None
    firstTimeCustomer: bool = False
    combineGroupId: str | None = None
    kind: Literal["DELIVERY", "PICKUP"] = "DELIVERY"
    linkedParcelId: str | None = None
    # Customer history and building, used by the failure risk model (AI-04).
    custDeliveries: int = 0
    custFailures: int = 0
    gated: bool = False


class SnapshotAgent(BaseModel):
    id: str
    name: str | None = None
    shift: tuple[str, str]
    vehicle: Literal["BIKE", "VAN"]
    capacityUnits: int
    maxStops: int
    allowsLarge: bool = True
    noShowProb: float = 0.04
    homeBase: Geo | None = None
    position: Geo | None = None
    utilisation7d: float = 0.8
    checkedIn: bool | None = None
    recentAbsences: int = 0
    absentYesterday: bool = False
    absenceRate90: float | None = None
    tenureDays: int = 365
    # Re-ordering during the day: the route starts no earlier than this time (HH:MM, India time).
    startAfter: str | None = None


class Reservation(BaseModel):
    window: WindowId
    pin: str
    units: int


class SlotSettings(BaseModel):
    windows: list[WindowId]
    bufferPct: float
    capacityMultiplierMax: float


class HistoryPoint(BaseModel):
    date: str
    pin: str
    parcels: float


class PinPoint(BaseModel):
    pin: str
    lat: float
    lng: float


class SlotPlanRequest(BaseModel):
    branchCode: str
    planDate: str
    settings: SlotSettings
    parcels: list[SnapshotParcel]
    agents: list[SnapshotAgent]
    reservations: list[Reservation] = []
    depot: Geo
    history: list[HistoryPoint] = []
    pins: list[PinPoint] = []
    warehouseCapacity: int = 1200


class DispatchPlanRequest(BaseModel):
    branchCode: str
    date: str
    mode: Literal["PROVISIONAL", "FINAL", "RECOMPUTE", "REBALANCE"]
    parcels: list[SnapshotParcel]
    agents: list[SnapshotAgent]
    depot: Geo
    fixed: list[dict[str, str]] = []
    timeLimitSec: float = 30
    # Route cost settings in paise: bikePerKmPaise, vanPerKmPaise, perMinutePaise (defaults ₹3, ₹8 and ₹2).
    costs: dict[str, int] | None = None


class Envelope(BaseModel):
    decision: dict[str, Any]
    modelVersions: dict[str, str]
    fallbackUsed: bool
    explanation: str
    latencyMs: float


class GenericRequest(BaseModel):
    """Requests whose payloads are capability specific dictionaries."""

    model_config = ConfigDict(extra="allow")
    branchCode: str | None = None
