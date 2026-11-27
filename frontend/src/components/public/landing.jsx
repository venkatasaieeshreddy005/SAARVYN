/**
 * The public home page: the Lilac Meadow template with SAARVYN's story and live numbers.
 * Links to other pages go through the app's router (no full reload); "#" links scroll inside the page.
 */
import LilacMeadowLanding from "@/components/templates/lilac-meadow.jsx";
import { SaarvynMark } from "@/components/public/intro.jsx";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { useRouter } from "@/lib/router.jsx";

const FAQS = [
  {
    q: "How does a customer choose the hour?",
    a: "The evening before delivery the customer gets an email with a link. They pick a three hour window (9 to 12, 12 to 3, 3 to 6 or 6 to 9) that still has room in their area. If they do not choose by 10 PM, our AI picks the window they are most likely to be home for.",
  },
  {
    q: "What does the AI actually decide?",
    a: "Our own engine forecasts parcels per area, sets how many parcels each window can take, gives every agent their own zone, orders each route with OR-Tools and watches the day for late stops. Managers see every decision, can change it, and can undo it.",
  },
  {
    q: "How is a delivery proved?",
    a: "The agent scans the parcel barcode and enters a one time code the customer received by email. Cash on delivery is recorded in the same step.",
  },
  {
    q: "Which partners and cities?",
    a: "Hyderabad and Bengaluru are live in the demo, with 16 more cities planned. Amazon, Flipkart and Myntra integrations are simulated: SAARVYN is a demonstration platform and no partnership exists.",
  },
  {
    q: "What does it cost a partner?",
    a: "Partners pay per delivered parcel, with a credit if we miss a confirmed window. Customers never pay anything.",
  },
];

export function Landing() {
  const router = useRouter();
  const stats = useApi("/public/network-stats", { refetchInterval: 60_000 });
  const s = stats.data;
  const onTime = s?.insideWindowPct30d ?? s?.onTimeRate30d ?? 96;
  const pct = Math.round(typeof onTime === "number" && onTime <= 1 ? onTime * 100 : onTime);

  // Route links inside the app without reloading the page.
  const onClickCapture = (e) => {
    const a = e.target.closest?.("a[href]");
    if (!a) return;
    const href = a.getAttribute("href");
    if (!href || !href.startsWith("/") || a.target === "_blank" || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    router.push(href);
  };

  return (
    <div onClickCapture={onClickCapture}>
      <LilacMeadowLanding
        brand="SAARVYN"
        tokenName="SAARVYN"
        ticker="SAARVYN"
        logo={<SaarvynMark size={22} />}
        palette="lilac"
        theme="light"
        height="100svh"
        nav={[
          { label: "How it works", href: "#product" },
          { label: "Partners", href: "#business" },
          { label: "Track a parcel", href: "/track" },
          { label: "Contact", href: "/contact" },
        ]}
        cta={{ label: "Sign in", href: "/login" }}
        hero={{
          title: "Customers choose the hour.\nWe deliver inside it.",
          subtitle: `Last mile delivery in Hyderabad and Bengaluru. ${pct}% of parcels arrive inside the window the customer chose.`,
          action: { label: "Book a partner demo", href: "#join" },
        }}
        intro={{
          title: "What is SAARVYN?",
          body: "A delivery network where every customer books a three hour window the day before, and our own AI plans capacity, agents and routes around those choices, so the parcel arrives on the first attempt.",
          action: { label: "See how it works", href: "#product" },
        }}
        features={[
          {
            title: "Windows customers\nactually choose",
            body: "Four windows a day, booked the evening before. Capacity is planned per zone, so a window only shows as open when an agent can really make it.",
            visual: "flower",
          },
          {
            title: "Inside the window,\nnot around it",
            body: `Routes respect every booked window. Over the last 30 days ${pct}% of deliveries arrived inside it, proved by scan and a one time code.`,
            visual: "peg",
          },
          {
            title: "Planned by our\nown AI",
            body: "Forecasts, slot capacity, agent zones and routes are planned each evening and re planned live. Managers approve, change or undo every decision.",
            visual: "autopilot",
          },
        ]}
        backersLabel="Built for e-commerce partners. Integrations shown are simulated."
        backers={[
          { name: "Amazon (simulated)", glyph: "ring" },
          { name: "Flipkart (simulated)", glyph: "bars" },
          { name: "Myntra (simulated)", glyph: "wave" },
          { name: "Hyderabad", glyph: "leaf" },
          { name: "Bengaluru", glyph: "hex" },
          { name: "16 cities planned", glyph: "spark" },
        ]}
        useCasesCopy={{
          kicker: "SAARVYN for every team",
          title: "One platform, every role",
          body: "Partners send parcels, managers plan the day, agents deliver, support helps customers, and everyone sees the same live picture.",
        }}
        useCases={[
          {
            id: "business",
            title: "For e-commerce partners",
            body: "Send manifests by API or CSV, get signed webhooks for every step, and see on time rates, returns and invoices in your own portal.",
            action: { label: "Book a partner demo", href: "#join" },
            art: "temple",
          },
          {
            id: "operations",
            title: "For branch managers",
            body: "Tomorrow's plan arrives every evening: forecast per zone, capacity per window and each agent's zone. Change any number, approve within the hour, and watch the day live.",
            action: { label: "Sign in", href: "/login" },
            art: "blocks",
          },
          {
            id: "customers",
            title: "For customers",
            body: "Pick the window that suits you, change it if plans change, add someone who can receive it, and track every step with your parcel number.",
            action: { label: "Track a parcel", href: "/track" },
            art: "vault",
          },
        ]}
        calculator={{
          kicker: "Savings calculator",
          title: "What second trips cost you",
          body: "Every failed first attempt is another trip. Drag to see what that costs at your volume, with SAARVYN next to a typical courier.",
          apy: 96,
          benchmarkApy: 85,
          benchmarkLabel: "Typical courier",
          perTrip: 45,
          defaultDeposit: 20000,
          disclaimer: "Illustrative: ₹45 per second trip, typical first attempt success of 85%. SAARVYN figure from simulated demo data.",
        }}
        faqCopy={{ kicker: "FAQ", title: "Questions, answered", body: "Everything partners and customers usually ask first." }}
        faqs={FAQS}
        join={{
          title: "Book a partner demo",
          body: "Leave your work email and we will set up a walkthrough with your own volumes. By sending it you accept our privacy notice.",
          placeholder: "you@company.com",
          action: "Book a demo",
          success: "Thank you. We will email you to set up the demo.",
        }}
        onJoin={async (email) => {
          const domain = email.split("@")[1] ?? "Company";
          await api("/public/leads", {
            body: {
              name: email.split("@")[0],
              email,
              company: domain.split(".")[0].replace(/^\w/, (c) => c.toUpperCase()),
              message: "Demo request from the home page.",
              consent: true,
            },
          });
        }}
        tagline="Deliveries customers schedule. A demonstration platform with simulated data."
        columns={[
          {
            title: "Product",
            links: [
              { label: "How it works", href: "#product" },
              { label: "Track a parcel", href: "/track" },
              { label: "Sign in", href: "/login" },
            ],
          },
          {
            title: "Company",
            links: [
              { label: "Contact", href: "/contact" },
              { label: "Data requests", href: "/legal/data-requests" },
              { label: "Accessibility", href: "/legal/accessibility" },
            ],
          },
        ]}
        socials={[]}
        legal={[
          { label: "Privacy", href: "/legal/privacy" },
          { label: "Terms", href: "/legal/terms" },
          { label: "Cookies", href: "/legal/cookies" },
          { label: "Refunds", href: "/legal/refunds" },
        ]}
        copyright="© 2026 SAARVYN. Not a registered company; partner integrations are simulated."
      />
    </div>
  );
}
