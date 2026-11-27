// Generated from the src/pages folder: every folder is a URL segment, page.jsx is the page, layout.jsx wraps the
// pages below it, [id] is a URL parameter and (group) folders group pages without adding to the URL.
import { lazy } from "react";
import { errorPage, layout, page } from "@/lib/route-helpers.jsx";

const P0 = lazy(() => import("./pages/(public)/page.jsx"));
const P1 = lazy(() => import("./pages/(public)/contact/page.jsx"));
const P2 = lazy(() => import("./pages/(public)/g/[token]/page.jsx"));
const P3 = lazy(() => import("./pages/(public)/invite/[token]/page.jsx"));
const P4 = lazy(() => import("./pages/(public)/legal/[slug]/page.jsx"));
const P5 = lazy(() => import("./pages/(public)/login/page.jsx"));
const P6 = lazy(() => import("./pages/(public)/login/magic/page.jsx"));
const P7 = lazy(() => import("./pages/(public)/reset/[token]/page.jsx"));
const P8 = lazy(() => import("./pages/(public)/server-error/page.jsx"));
const P9 = lazy(() => import("./pages/(public)/track/page.jsx"));
const P10 = lazy(() => import("./pages/(public)/layout.jsx"));
const P11 = lazy(() => import("./pages/account/page.jsx"));
const P12 = lazy(() => import("./pages/account/layout.jsx"));
const P13 = lazy(() => import("./pages/admin/page.jsx"));
const P14 = lazy(() => import("./pages/admin/ai/page.jsx"));
const P15 = lazy(() => import("./pages/admin/ai/whatif/page.jsx"));
const P16 = lazy(() => import("./pages/admin/audit/page.jsx"));
const P17 = lazy(() => import("./pages/admin/branches/page.jsx"));
const P18 = lazy(() => import("./pages/admin/branches/new/page.jsx"));
const P19 = lazy(() => import("./pages/admin/branches/[id]/page.jsx"));
const P20 = lazy(() => import("./pages/admin/branches/[id]/launch/page.jsx"));
const P21 = lazy(() => import("./pages/admin/data-requests/page.jsx"));
const P22 = lazy(() => import("./pages/admin/employees/page.jsx"));
const P23 = lazy(() => import("./pages/admin/finance/page.jsx"));
const P24 = lazy(() => import("./pages/admin/incidents/page.jsx"));
const P25 = lazy(() => import("./pages/admin/leads/page.jsx"));
const P26 = lazy(() => import("./pages/admin/managers/page.jsx"));
const P27 = lazy(() => import("./pages/admin/map/page.jsx"));
const P28 = lazy(() => import("./pages/admin/parcels/page.jsx"));
const P29 = lazy(() => import("./pages/admin/parcels/[id]/page.jsx"));
const P30 = lazy(() => import("./pages/admin/partners/page.jsx"));
const P31 = lazy(() => import("./pages/admin/partners/[id]/page.jsx"));
const P32 = lazy(() => import("./pages/admin/reports/page.jsx"));
const P33 = lazy(() => import("./pages/admin/returns/page.jsx"));
const P34 = lazy(() => import("./pages/admin/settings/page.jsx"));
const P35 = lazy(() => import("./pages/admin/simulator/page.jsx"));
const P36 = lazy(() => import("./pages/admin/layout.jsx"));
const P37 = lazy(() => import("./pages/agent/page.jsx"));
const P38 = lazy(() => import("./pages/agent/handover/page.jsx"));
const P39 = lazy(() => import("./pages/agent/me/page.jsx"));
const P40 = lazy(() => import("./pages/agent/returns/page.jsx"));
const P41 = lazy(() => import("./pages/agent/route/page.jsx"));
const P42 = lazy(() => import("./pages/agent/scan/page.jsx"));
const P43 = lazy(() => import("./pages/agent/stop/[id]/page.jsx"));
const P44 = lazy(() => import("./pages/agent/stop/[id]/deliver/page.jsx"));
const P45 = lazy(() => import("./pages/agent/stop/[id]/fail/page.jsx"));
const P46 = lazy(() => import("./pages/agent/layout.jsx"));
const P47 = lazy(() => import("./pages/app/page.jsx"));
const P48 = lazy(() => import("./pages/app/addresses/page.jsx"));
const P49 = lazy(() => import("./pages/app/help/page.jsx"));
const P50 = lazy(() => import("./pages/app/parcels/[id]/page.jsx"));
const P51 = lazy(() => import("./pages/app/preferences/page.jsx"));
const P52 = lazy(() => import("./pages/app/privacy/page.jsx"));
const P53 = lazy(() => import("./pages/app/returns/[id]/page.jsx"));
const P54 = lazy(() => import("./pages/app/layout.jsx"));
const P55 = lazy(() => import("./pages/branch/page.jsx"));
const P56 = lazy(() => import("./pages/branch/agents/page.jsx"));
const P57 = lazy(() => import("./pages/branch/cod/page.jsx"));
const P58 = lazy(() => import("./pages/branch/digital-twin/page.jsx"));
const P59 = lazy(() => import("./pages/branch/dispatch/page.jsx"));
const P60 = lazy(() => import("./pages/branch/heatmap/page.jsx"));
const P61 = lazy(() => import("./pages/branch/incidents/page.jsx"));
const P62 = lazy(() => import("./pages/branch/parcels/page.jsx"));
const P63 = lazy(() => import("./pages/branch/parcels/[id]/page.jsx"));
const P64 = lazy(() => import("./pages/branch/plan/page.jsx"));
const P65 = lazy(() => import("./pages/branch/reports/page.jsx"));
const P66 = lazy(() => import("./pages/branch/returns/page.jsx"));
const P67 = lazy(() => import("./pages/branch/routes/page.jsx"));
const P68 = lazy(() => import("./pages/branch/settings/page.jsx"));
const P69 = lazy(() => import("./pages/branch/shifts/page.jsx"));
const P70 = lazy(() => import("./pages/branch/team/page.jsx"));
const P71 = lazy(() => import("./pages/branch/tickets/page.jsx"));
const P72 = lazy(() => import("./pages/branch/warehouse/page.jsx"));
const P73 = lazy(() => import("./pages/branch/layout.jsx"));
const P74 = lazy(() => import("./pages/partner/page.jsx"));
const P75 = lazy(() => import("./pages/partner/integration/page.jsx"));
const P76 = lazy(() => import("./pages/partner/manifests/page.jsx"));
const P77 = lazy(() => import("./pages/partner/performance/page.jsx"));
const P78 = lazy(() => import("./pages/partner/reconciliation/page.jsx"));
const P79 = lazy(() => import("./pages/partner/returns/page.jsx"));
const P80 = lazy(() => import("./pages/partner/shipments/page.jsx"));
const P81 = lazy(() => import("./pages/partner/shipments/[id]/page.jsx"));
const P82 = lazy(() => import("./pages/partner/support/page.jsx"));
const P83 = lazy(() => import("./pages/partner/team/page.jsx"));
const P84 = lazy(() => import("./pages/partner/layout.jsx"));
const P85 = lazy(() => import("./pages/support/page.jsx"));
const P86 = lazy(() => import("./pages/support/parcels/[id]/page.jsx"));
const P87 = lazy(() => import("./pages/support/search/page.jsx"));
const P88 = lazy(() => import("./pages/support/layout.jsx"));
const P89 = lazy(() => import("./pages/warehouse/page.jsx"));
const P90 = lazy(() => import("./pages/warehouse/cod/page.jsx"));
const P91 = lazy(() => import("./pages/warehouse/dispatch/page.jsx"));
const P92 = lazy(() => import("./pages/warehouse/inventory/page.jsx"));
const P93 = lazy(() => import("./pages/warehouse/labels/page.jsx"));
const P94 = lazy(() => import("./pages/warehouse/partner-handover/page.jsx"));
const P95 = lazy(() => import("./pages/warehouse/receive/page.jsx"));
const P96 = lazy(() => import("./pages/warehouse/returns-in/page.jsx"));
const P97 = lazy(() => import("./pages/warehouse/layout.jsx"));
const P98 = lazy(() => import("./pages/error.jsx"));
const P99 = lazy(() => import("./pages/not-found.jsx"));
const P100 = lazy(() => import("./pages/admin/live/page.jsx"));
const P101 = lazy(() => import("./pages/branch/live/page.jsx"));
const P102 = lazy(() => import("./pages/admin/people/page.jsx"));
const P103 = lazy(() => import("./pages/branch/zones/page.jsx"));
const P104 = lazy(() => import("./pages/warehouse/shift-start/page.jsx"));
const P105 = lazy(() => import("./pages/(public)/feedback/[token]/page.jsx"));
const P106 = lazy(() => import("./pages/branch/feedback/page.jsx"));
const P107 = lazy(() => import("./pages/admin/feedback/page.jsx"));
const P108 = lazy(() => import("./pages/warehouse/intake/page.jsx"));
const P109 = lazy(() => import("./pages/branch/approvals/page.jsx"));

export const routes = [
  {
    path: "/",
    errorElement: errorPage(P98),
    children: [
      {
        element: layout(P10),
        children: [
          { index: true, element: page(P0) },
          { path: "contact", children: [{ index: true, element: page(P1, "Contact") }] },
          {
            path: "feedback",
            children: [{ path: ":token", children: [{ index: true, element: page(P105, "Rate your delivery") }] }],
          },
          {
            path: "g",
            children: [{ path: ":token", children: [{ index: true, element: page(P2, "Your delivery") }] }],
          },
          {
            path: "invite",
            children: [{ path: ":token", children: [{ index: true, element: page(P3, "Accept invitation") }] }],
          },
          { path: "legal", children: [{ path: ":slug", children: [{ index: true, element: page(P4) }] }] },
          {
            path: "login",
            children: [
              { index: true, element: page(P5, "Sign in") },
              { path: "magic", children: [{ index: true, element: page(P6) }] },
            ],
          },
          {
            path: "reset",
            children: [{ path: ":token", children: [{ index: true, element: page(P7, "Reset password") }] }],
          },
          { path: "server-error", children: [{ index: true, element: page(P8, "Server error") }] },
          { path: "track", children: [{ index: true, element: page(P9, "Track a parcel") }] },
        ],
      },
      { path: "account", element: layout(P12), children: [{ index: true, element: page(P11) }] },
      {
        path: "admin",
        element: layout(P36),
        children: [
          { index: true, element: page(P13) },
          {
            path: "ai",
            children: [
              { index: true, element: page(P14) },
              { path: "whatif", children: [{ index: true, element: page(P15) }] },
            ],
          },
          { path: "audit", children: [{ index: true, element: page(P16) }] },
          {
            path: "branches",
            children: [
              { index: true, element: page(P17) },
              { path: "new", children: [{ index: true, element: page(P18) }] },
              {
                path: ":id",
                children: [
                  { index: true, element: page(P19) },
                  { path: "launch", children: [{ index: true, element: page(P20) }] },
                ],
              },
            ],
          },
          { path: "data-requests", children: [{ index: true, element: page(P21) }] },
          { path: "employees", children: [{ index: true, element: page(P22) }] },
          { path: "finance", children: [{ index: true, element: page(P23) }] },
          { path: "incidents", children: [{ index: true, element: page(P24) }] },
          { path: "leads", children: [{ index: true, element: page(P25) }] },
          { path: "live", children: [{ index: true, element: page(P100, "Live operations") }] },
          { path: "feedback", children: [{ index: true, element: page(P107, "Customer feedback") }] },
          { path: "managers", children: [{ index: true, element: page(P26) }] },
          { path: "map", children: [{ index: true, element: page(P27) }] },
          {
            path: "parcels",
            children: [
              { index: true, element: page(P28) },
              { path: ":id", children: [{ index: true, element: page(P29) }] },
            ],
          },
          {
            path: "partners",
            children: [
              { index: true, element: page(P30) },
              { path: ":id", children: [{ index: true, element: page(P31) }] },
            ],
          },
          { path: "people", children: [{ index: true, element: page(P102, "People") }] },
          { path: "reports", children: [{ index: true, element: page(P32) }] },
          { path: "returns", children: [{ index: true, element: page(P33) }] },
          { path: "settings", children: [{ index: true, element: page(P34) }] },
          { path: "simulator", children: [{ index: true, element: page(P35) }] },
        ],
      },
      {
        path: "agent",
        element: layout(P46),
        children: [
          { index: true, element: page(P37) },
          { path: "handover", children: [{ index: true, element: page(P38) }] },
          { path: "me", children: [{ index: true, element: page(P39) }] },
          { path: "returns", children: [{ index: true, element: page(P40) }] },
          { path: "route", children: [{ index: true, element: page(P41) }] },
          { path: "scan", children: [{ index: true, element: page(P42) }] },
          {
            path: "stop",
            children: [
              {
                path: ":id",
                children: [
                  { index: true, element: page(P43) },
                  { path: "deliver", children: [{ index: true, element: page(P44) }] },
                  { path: "fail", children: [{ index: true, element: page(P45) }] },
                ],
              },
            ],
          },
        ],
      },
      {
        path: "app",
        element: layout(P54),
        children: [
          { index: true, element: page(P47) },
          { path: "addresses", children: [{ index: true, element: page(P48) }] },
          { path: "help", children: [{ index: true, element: page(P49) }] },
          { path: "parcels", children: [{ path: ":id", children: [{ index: true, element: page(P50) }] }] },
          { path: "preferences", children: [{ index: true, element: page(P51) }] },
          { path: "privacy", children: [{ index: true, element: page(P52) }] },
          { path: "returns", children: [{ path: ":id", children: [{ index: true, element: page(P53) }] }] },
        ],
      },
      {
        path: "branch",
        element: layout(P73),
        children: [
          { index: true, element: page(P55) },
          { path: "agents", children: [{ index: true, element: page(P56) }] },
          { path: "cod", children: [{ index: true, element: page(P57) }] },
          { path: "digital-twin", children: [{ index: true, element: page(P58) }] },
          { path: "dispatch", children: [{ index: true, element: page(P59) }] },
          { path: "heatmap", children: [{ index: true, element: page(P60) }] },
          { path: "incidents", children: [{ index: true, element: page(P61) }] },
          { path: "live", children: [{ index: true, element: page(P101, "Live operations") }] },
          { path: "feedback", children: [{ index: true, element: page(P106, "Customer feedback") }] },
          { path: "approvals", children: [{ index: true, element: page(P109, "Parcel approvals") }] },
          {
            path: "parcels",
            children: [
              { index: true, element: page(P62) },
              { path: ":id", children: [{ index: true, element: page(P63) }] },
            ],
          },
          { path: "plan", children: [{ index: true, element: page(P64) }] },
          { path: "reports", children: [{ index: true, element: page(P65) }] },
          { path: "returns", children: [{ index: true, element: page(P66) }] },
          { path: "routes", children: [{ index: true, element: page(P67) }] },
          { path: "settings", children: [{ index: true, element: page(P68) }] },
          { path: "shifts", children: [{ index: true, element: page(P69) }] },
          { path: "team", children: [{ index: true, element: page(P70) }] },
          { path: "tickets", children: [{ index: true, element: page(P71) }] },
          { path: "warehouse", children: [{ index: true, element: page(P72) }] },
          { path: "zones", children: [{ index: true, element: page(P103, "Zones") }] },
        ],
      },
      {
        path: "partner",
        element: layout(P84),
        children: [
          { index: true, element: page(P74) },
          { path: "integration", children: [{ index: true, element: page(P75) }] },
          { path: "manifests", children: [{ index: true, element: page(P76) }] },
          { path: "performance", children: [{ index: true, element: page(P77) }] },
          { path: "reconciliation", children: [{ index: true, element: page(P78) }] },
          { path: "returns", children: [{ index: true, element: page(P79) }] },
          {
            path: "shipments",
            children: [
              { index: true, element: page(P80) },
              { path: ":id", children: [{ index: true, element: page(P81) }] },
            ],
          },
          { path: "support", children: [{ index: true, element: page(P82) }] },
          { path: "team", children: [{ index: true, element: page(P83) }] },
        ],
      },
      {
        path: "support",
        element: layout(P88),
        children: [
          { index: true, element: page(P85) },
          { path: "parcels", children: [{ path: ":id", children: [{ index: true, element: page(P86) }] }] },
          { path: "search", children: [{ index: true, element: page(P87) }] },
        ],
      },
      {
        path: "warehouse",
        element: layout(P97),
        children: [
          { index: true, element: page(P89) },
          { path: "cod", children: [{ index: true, element: page(P90) }] },
          { path: "dispatch", children: [{ index: true, element: page(P91) }] },
          { path: "inventory", children: [{ index: true, element: page(P92) }] },
          { path: "labels", children: [{ index: true, element: page(P93) }] },
          { path: "partner-handover", children: [{ index: true, element: page(P94) }] },
          { path: "receive", children: [{ index: true, element: page(P95) }] },
          { path: "returns-in", children: [{ index: true, element: page(P96) }] },
          { path: "shift-start", children: [{ index: true, element: page(P104, "Shift start") }] },
          { path: "intake", children: [{ index: true, element: page(P108, "New parcels") }] },
        ],
      },
    ],
  },
  { path: "*", element: page(P99, "Not found") },
];
