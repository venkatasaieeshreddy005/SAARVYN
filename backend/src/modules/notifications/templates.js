import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Img,
  Link,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import { render } from "@react-email/render";
import { formatDay, formatIST, formatINR, WINDOWS } from "@saarvyn/shared";
import { config } from "../../config.js";
const s = (v, d = "") => (v === undefined || v === null ? d : String(v));
const win = (w) => (w && WINDOWS[w] ? WINDOWS[w].label : "");
const day = (d) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? formatDay(d) : s(d));
const web = () => config().WEB_ORIGIN;
export const TEMPLATES = {
  slot_invite: (d) => ({
    subject: `Choose a delivery window for your ${s(d.partnerName)} parcel`,
    preview: "Pick a three hour window for tomorrow",
    heading: `Hello ${s(d.firstName, "there")}, choose your delivery window`,
    paragraphs: [
      `Your ${s(d.partnerName)} parcel ${s(d.parcelCode)} is with SAARVYN in ${s(d.city)}.`,
      `Pick a three hour window from ${day(d.earliestDate)}. Windows fill up, so choose early.`,
    ],
    cta: { label: "Choose a window", url: s(d.link) },
    category: "TRANSACTIONAL",
  }),
  slot_confirmed: (d) => ({
    subject: `Delivery booked for ${day(d.date)}, ${win(d.window)}`,
    preview: "Your delivery window is confirmed",
    heading: "Your delivery window is confirmed",
    paragraphs: [
      `Parcel ${s(d.parcelCode)} will arrive on ${day(d.date)} between ${win(d.window)}.`,
      "You will get a one time code by email when the agent leaves the hub. Share it only at the door.",
    ],
    cta: d.link ? { label: "Manage this delivery", url: s(d.link) } : undefined,
    category: "TRANSACTIONAL",
  }),
  slot_auto_assigned: (d) => ({
    subject: `We picked ${win(d.window)} on ${day(d.date)} for your delivery`,
    preview: "You can still change the window",
    heading: `We picked ${win(d.window)} for you`,
    paragraphs: [
      `You did not choose a window for parcel ${s(d.parcelCode)}, so we picked the one most likely to work for you.`,
      `You can change it until 8 PM on ${day(d.changeUntil)}.`,
    ],
    cta: { label: "Change the window", url: s(d.link) },
    category: "TRANSACTIONAL",
  }),
  slot_changed_by_ops: (d) => ({
    subject: `Your delivery window changed to ${win(d.window)} on ${day(d.date)}`,
    preview: "Our team updated your delivery window",
    heading: "Your delivery window was updated",
    paragraphs: [
      `Our team moved parcel ${s(d.parcelCode)} to ${day(d.date)}, ${win(d.window)}.`,
      s(d.reason) ? `Reason: ${s(d.reason)}.` : "",
      "Reply to this email if this time does not work.",
    ].filter(Boolean),
    cta: d.link ? { label: "Manage this delivery", url: s(d.link) } : undefined,
    category: "TRANSACTIONAL",
  }),
  out_for_delivery: (d) => ({
    subject: `Out for delivery today: ${s(d.parcelCode)}`,
    preview: "Your delivery code is sent when the agent reaches you",
    heading: "Your parcel is out for delivery",
    paragraphs: [
      `${s(d.agentFirstName, "Our agent")} is bringing parcel ${s(d.parcelCode)} today between ${win(d.window)}.`,
      "When the agent reaches your door you will get a delivery code by email. Share it only with the agent.",
    ],
    cta: d.link ? { label: "See delivery status", url: s(d.link) } : undefined,
    category: "TRANSACTIONAL",
  }),
  delivery_code: (d) => ({
    subject: `Your delivery code is ${s(d.otp)}`,
    preview: "Your agent has arrived. Share this code at the door.",
    heading: "Your agent has arrived",
    paragraphs: [
      `${s(d.agentFirstName, "Our agent")} is at your address with parcel ${s(d.parcelCode)}.`,
      "Share this code only with the agent at your door. It is valid until 11:59 PM today.",
    ],
    code: s(d.otp),
    cta: d.link ? { label: "See delivery status", url: s(d.link) } : undefined,
    category: "TRANSACTIONAL",
  }),
  pickup_code: (d) => ({
    subject: `Your return pickup code is ${s(d.code)}`,
    preview: "Your agent has arrived for the return pickup",
    heading: "Your agent has arrived for the pickup",
    paragraphs: [
      `${s(d.agentFirstName, "Our agent")} is at your address to pick up return ${s(d.returnCode)}.`,
      "Share this code only with the agent at your door.",
    ],
    code: s(d.code),
    category: "TRANSACTIONAL",
  }),
  shift_start_code: (d) => ({
    subject: `Your shift start code is ${s(d.code)}`,
    preview: "Enter it in the SAARVYN agent page to start your shift",
    heading: "Start your shift",
    paragraphs: [
      `${s(d.operatorName, "The warehouse")} at ${s(d.branchCode)} sent you this code to confirm you are at the warehouse.`,
      "Enter it on your Today page. It is valid for 15 minutes.",
    ],
    code: s(d.code),
    category: "TRANSACTIONAL",
  }),
  feedback_request: (d) => ({
    subject: `How was your delivery of ${s(d.parcelCode)}?`,
    preview: "Five quick questions, star ratings only",
    heading: "Tell us how we did",
    paragraphs: [
      `${s(d.agentFirstName, "Our agent")} delivered parcel ${s(d.parcelCode)}. Rate five short questions with stars; it takes under a minute.`,
      "The link works for 3 days.",
    ],
    cta: { label: "Rate your delivery", url: s(d.link) },
    category: "TRANSACTIONAL",
  }),
  missed_sorry_reschedule: (d) => ({
    subject: `Sorry, we could not deliver ${s(d.parcelCode)} today`,
    preview: "Choose a new window from tomorrow",
    heading: "Sorry we missed your delivery today",
    paragraphs: [
      `We could not reach you within ${win(d.window)} today. We are sorry for the trouble.`,
      "Please choose a new delivery window from tomorrow onwards.",
    ],
    cta: d.link ? { label: "Choose a new window", url: s(d.link) } : undefined,
    category: "TRANSACTIONAL",
  }),
  out_for_delivery_otp: (d) => ({
    subject: `Out for delivery today: your code is ${s(d.otp)}`,
    preview: "Share this code with the agent at your door",
    heading: "Your parcel is out for delivery",
    paragraphs: [
      `${s(d.agentFirstName, "Our agent")} is bringing parcel ${s(d.parcelCode)} today between ${win(d.window)}.`,
      "Share this code only with the agent at your door. It is valid until 11:59 PM today.",
    ],
    code: s(d.otp),
    cta: d.link ? { label: "See delivery status", url: s(d.link) } : undefined,
    category: "TRANSACTIONAL",
  }),
  delivered: (d) => ({
    subject: `Delivered: ${s(d.parcelCode)}`,
    preview: "Your parcel was delivered",
    heading: "Your parcel was delivered",
    paragraphs: [
      `Parcel ${s(d.parcelCode)} was delivered at ${d.at ? formatIST(String(d.at)) : ""} to ${s(d.receiverName, "you")}.`,
      "Thank you for choosing your window.",
    ],
    category: "TRANSACTIONAL",
  }),
  attempt_failed: (d) => ({
    subject: `We could not deliver ${s(d.parcelCode)} today`,
    preview: "Choose a new delivery window",
    heading: "We missed you today",
    paragraphs: [
      `Our agent could not deliver parcel ${s(d.parcelCode)}: ${s(d.reasonLabel, "the attempt failed")}.`,
      "Choose a new window and we will try again.",
    ],
    cta: { label: "Choose a new window", url: s(d.link) },
    category: "TRANSACTIONAL",
  }),
  delivery_late_apology: (d) => ({
    subject: "Sorry we were late",
    preview: "You get priority on your next delivery",
    heading: "Sorry we missed your window",
    paragraphs: [
      `Parcel ${s(d.parcelCode)} arrived after the window you chose.`,
      "Your next delivery gets priority when you pick a window.",
    ],
    category: "TRANSACTIONAL",
  }),
  return_pickup_invite: (d) => ({
    subject: "Choose a pickup window for your return",
    preview: "Pick a three hour window for the pickup",
    heading: "Choose a pickup window",
    paragraphs: [
      `${s(d.partnerName)} asked SAARVYN to collect return ${s(d.returnCode)}.`,
      "Pick a window. The agent will ask for the pickup code below.",
    ],
    code: s(d.pickupCode) || undefined,
    cta: { label: "Choose a pickup window", url: s(d.link) },
    category: "TRANSACTIONAL",
  }),
  return_pickup_confirmed: (d) => ({
    subject: `Pickup booked for ${day(d.date)}, ${win(d.window)}`,
    preview: "Your pickup window is confirmed",
    heading: "Pickup confirmed",
    paragraphs: [
      `We will collect return ${s(d.returnCode)} on ${day(d.date)} between ${win(d.window)}.`,
      "Keep the item packed and the pickup code ready.",
    ],
    category: "TRANSACTIONAL",
  }),
  return_picked_up: (d) => ({
    subject: `Return ${s(d.returnCode)} picked up`,
    preview: "We have your return",
    heading: "We have your return",
    paragraphs: [
      `Return ${s(d.returnCode)} was collected and is on its way to ${s(d.partnerName)}.`,
      "Refunds are handled by the seller.",
    ],
    category: "TRANSACTIONAL",
  }),
  customer_magic_link: (d) => ({
    subject: "Your SAARVYN sign in link",
    preview: "This link works for 15 minutes",
    heading: "Sign in to SAARVYN",
    paragraphs: [
      "Use this link to see all your parcels. It works once and expires in 15 minutes.",
      "If you did not ask for it, ignore this email.",
    ],
    cta: { label: "Sign in", url: s(d.link) },
    category: "TRANSACTIONAL",
  }),
  password_reset: (d) => ({
    subject: "Reset your SAARVYN password",
    preview: "This link works for 1 hour",
    heading: "Reset your password",
    paragraphs: [
      "Use this link to set a new password. It works once.",
      "If you did not ask for it, ignore this email.",
    ],
    cta: { label: "Set a new password", url: s(d.link) },
    category: "TRANSACTIONAL",
  }),
  employee_invite: (d) => ({
    subject: `You are invited to SAARVYN as ${s(d.roleLabel)}`,
    preview: "Set your password to get started",
    heading: `Welcome to SAARVYN, ${s(d.firstName, "there")}`,
    paragraphs: [
      `${s(d.invitedBy, "SAARVYN")} invited you to join as ${s(d.roleLabel)}${d.branch ? ` for ${s(d.branch)}` : ""}.`,
      "Set your password within 72 hours.",
    ],
    cta: { label: "Set your password", url: s(d.link) },
    category: "TRANSACTIONAL",
  }),
  partner_user_invite: (d) => ({
    subject: `You are invited to the SAARVYN partner portal for ${s(d.partnerName)}`,
    preview: "Set your password to get started",
    heading: "Join the partner portal",
    paragraphs: [
      `You can track shipments, manifests, returns and invoices for ${s(d.partnerName)}.`,
      "Set your password within 72 hours.",
    ],
    cta: { label: "Set your password", url: s(d.link) },
    category: "TRANSACTIONAL",
  }),
  reauth_code: (d) => ({
    subject: "Your SAARVYN confirmation code",
    preview: "Use this code to confirm a sensitive action",
    heading: "Confirm it is you",
    paragraphs: ["Enter this code to continue. It expires in 10 minutes."],
    code: s(d.code),
    category: "TRANSACTIONAL",
  }),
  data_request_received: (d) => ({
    subject: `We received your request ${s(d.code)}`,
    preview: "We will respond within 30 days",
    heading: "We received your request",
    paragraphs: [
      `Request ${s(d.code)} (${s(d.typeLabel)}) is logged. We respond within 30 days, by ${day(d.dueDate)}.`,
      s(d.emailCode) ? "Your verification code is below." : "",
    ].filter(Boolean),
    code: s(d.emailCode) || undefined,
    category: "TRANSACTIONAL",
  }),
  data_export_ready: () => ({
    subject: "Your SAARVYN data export is ready",
    preview: "Download your data",
    heading: "Your data export is ready",
    paragraphs: ["Sign in and open My data to download the JSON file."],
    cta: { label: "Open My data", url: `${web()}/app/privacy` },
    category: "TRANSACTIONAL",
  }),
  daily_branch_report: (d) => ({
    subject: `Daily report ${s(d.branchCode)} ${day(d.date)}`,
    preview: "Today's operations at a glance",
    heading: `Daily report for ${s(d.branchCode)}`,
    paragraphs: s(d.text).split("\n\n"),
    cta: { label: "Open reports", url: `${web()}/branch/reports` },
    category: "REPORT",
  }),
  lead_received: (d) => ({
    subject: `New partner lead: ${s(d.company)}`,
    preview: "Someone booked a partner demo",
    heading: "New partner demo request",
    paragraphs: [
      `${s(d.name)} from ${s(d.company)} (${s(d.monthlyParcels, "volume not given")}) asked for a demo.`,
      s(d.message),
    ].filter(Boolean),
    cta: { label: "Open leads", url: `${web()}/admin/leads` },
    category: "TRANSACTIONAL",
  }),
};
function Layout({ c, unsubscribeUrl }) {
  const base = web();
  return _jsxs(Html, {
    lang: "en-IN",
    children: [
      _jsx(Head, {}),
      _jsx(Preview, { children: c.preview }),
      _jsx(Body, {
        style: { backgroundColor: "#F6F6F4", fontFamily: "Geist, Arial, sans-serif", color: "#111111" },
        children: _jsxs(Container, {
          style: {
            backgroundColor: "#FFFFFF",
            borderRadius: 16,
            padding: 32,
            maxWidth: 560,
            border: "1px solid #E4E4E0",
          },
          children: [
            _jsx(Img, { src: `${base}/brand/saarvyn-icon-512.png`, width: "40", height: "40", alt: "SAARVYN" }),
            _jsx(Heading, {
              as: "h1",
              style: { fontSize: 24, lineHeight: "32px", fontWeight: 600 },
              children: c.heading,
            }),
            c.paragraphs.map((p, i) => _jsx(Text, { style: { fontSize: 16, lineHeight: "24px" }, children: p }, i)),
            c.code
              ? _jsx(Section, {
                  style: { backgroundColor: "#F0F0EE", borderRadius: 8, padding: 16, textAlign: "center" },
                  children: _jsx(Text, {
                    style: {
                      fontFamily: "Geist Mono, monospace",
                      fontSize: 32,
                      letterSpacing: 8,
                      fontWeight: 600,
                      margin: 0,
                    },
                    children: c.code,
                  }),
                })
              : null,
            c.cta
              ? _jsx(Button, {
                  href: c.cta.url,
                  style: {
                    backgroundColor: "#0F766E",
                    color: "#FFFFFF",
                    borderRadius: 8,
                    padding: "8px 12px",
                    fontWeight: 600,
                    fontSize: 16,
                    marginTop: 16,
                  },
                  children: c.cta.label,
                })
              : null,
            _jsx(Hr, { style: { borderColor: "#E4E4E0", margin: "24px 0" } }),
            _jsxs(Text, {
              style: { fontSize: 12, lineHeight: "16px", color: "#5B5B57" },
              children: [
                "All times are in IST. Need help? ",
                _jsx(Link, { href: `${base}/contact`, children: "Contact support" }),
                " \u00B7 ",
                _jsx(Link, { href: `${base}/legal/privacy`, children: "Privacy notice" }),
                " \u00B7",
                " ",
                unsubscribeUrl
                  ? _jsx(Link, { href: unsubscribeUrl, children: "Unsubscribe from reports" })
                  : _jsx(Link, { href: `${base}/app/preferences`, children: "Manage email preferences" }),
              ],
            }),
            _jsx(Text, {
              style: { fontSize: 12, lineHeight: "16px", color: "#5B5B57" },
              children:
                "SAARVYN is a demonstration platform and not a registered company. Integrations with Amazon, Flipkart and Myntra are simulated; no partnership exists.",
            }),
          ],
        }),
      }),
    ],
  });
}
export async function renderEmail(template, data) {
  const c = TEMPLATES[template](data);
  const unsubscribeUrl =
    c.category === "REPORT"
      ? `${config().API_URL}/api/v1/public/unsubscribe?u=${encodeURIComponent(s(data.unsubscribeToken))}`
      : undefined;
  const html = await render(_jsx(Layout, { c: c, unsubscribeUrl: unsubscribeUrl }));
  const text = [
    c.heading,
    ...c.paragraphs,
    c.code ? `Code: ${c.code}` : "",
    c.cta ? `${c.cta.label}: ${c.cta.url}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { subject: c.subject, html, text, category: c.category, unsubscribeUrl };
}
export const moneyText = (p) => formatINR(p);
