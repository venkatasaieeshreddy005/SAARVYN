/** Legal page content (12 §5). Plain English. This is an implementation checklist, not legal advice. */
export const LEGAL_UPDATED = "1 November 2026";
const DISCLAIMER =
  "SAARVYN is a demonstration platform and not a registered company. Integrations with Amazon, Flipkart and Myntra are simulated and no partnership exists. Data in the demo is simulated.";
export const LEGAL = {
  privacy: {
    title: "Privacy policy",
    intro:
      "This notice explains what personal data SAARVYN handles, why, for how long, and how you can use your rights under the Digital Personal Data Protection Act, 2023.",
    sections: [
      {
        h: "Who we are",
        p: [DISCLAIMER, "For this notice, SAARVYN is the data fiduciary for delivery operations it performs."],
      },
      {
        h: "Data we collect",
        table: [
          [
            "Customers",
            "Name, phone, email, delivery address and PIN code, window choices, delivery instructions, alternate recipients, support messages.",
          ],
          [
            "Delivery agents",
            "Name, contact, vehicle, shifts, attendance and, only during a shift and with separate consent, location.",
          ],
          ["Employees and partner users", "Name, work email, phone, role, sign in records."],
          ["Partner leads and contact forms", "Name, work email, company, message."],
        ],
      },
      {
        h: "Why we use it",
        list: [
          "To deliver parcels inside the window you chose and prove delivery with a one time code.",
          "To run returns, exchanges and cash on delivery.",
          "To answer support requests.",
          "To send service emails about your deliveries. We send no marketing emails.",
        ],
      },
      {
        h: "Legal basis",
        p: [
          "We rely on your consent, recorded when you first sign in or schedule a delivery, and on legitimate uses permitted by the Act, such as fulfilling a delivery a seller asked us to make.",
        ],
      },
      {
        h: "Sharing",
        list: [
          "Sellers and marketplaces receive delivery status for their own shipments only.",
          "Our email provider processes email addresses to send service emails.",
          "We never sell personal data and use no advertising or analytics trackers.",
        ],
      },
      {
        h: "Retention",
        table: [
          ["Agent locations", "30 days"],
          ["Delivery code hashes", "Until the end of the day"],
          ["Proof photos", "180 days"],
          ["Assistant chat sessions", "30 days"],
          ["Notifications", "90 days"],
          ["Audit logs", "3 years"],
          ["Customer personal data", "2 years after the last parcel, then erased automatically"],
        ],
      },
      {
        h: "Your rights",
        p: [
          "You can ask for a copy of your data, correct it, erase it once your parcels are closed, withdraw consent, or raise a grievance. Signed in customers use My data in the app. Anyone can use the data requests page. We reply within 30 days.",
        ],
      },
      {
        h: "Grievance officer",
        p: ["Grievance officer, SAARVYN demonstration platform. Email grievance@saarvyn.test."],
      },
      { h: "Cookies", p: ["We use only essential cookies. See the cookie policy."] },
      { h: "Children", p: ["The service is not directed at children and we collect no age data."] },
      {
        h: "Changes",
        p: ["We will show the new date at the top of this page and, for material changes, tell signed in users."],
      },
    ],
  },
  terms: {
    title: "Terms of service",
    intro:
      "These terms apply to anyone using SAARVYN, including partners, their teams, employees and customers managing a delivery.",
    sections: [
      { h: "Demonstration nature", p: [DISCLAIMER, "No real parcels are moved and no real payments are taken."] },
      {
        h: "Acceptable use",
        list: [
          "Do not try to access data you are not permitted to see.",
          "Do not overload or probe the service.",
          "Do not use the service to send unlawful content.",
        ],
      },
      {
        h: "Accounts",
        p: [
          "Keep your password private. You are responsible for actions taken with your account. We may suspend accounts that break these terms.",
        ],
      },
      {
        h: "Partner obligations",
        p: [
          "Partners send accurate manifests, keep API keys secret, and use customer data only to fulfil their orders.",
        ],
      },
      {
        h: "Delivery windows",
        p: [
          "Windows are targets. When we miss a window we credit the partner the penalty in their agreement, ₹20 by default, and give the customer priority the next day.",
        ],
      },
      {
        h: "Limitation of liability",
        p: ["To the extent the law allows, our liability is limited to the fees paid for the affected delivery."],
      },
      {
        h: "Governing law",
        p: ["These terms are governed by the laws of India. Courts in Telangana have jurisdiction."],
      },
      { h: "Contact", p: ["Use the contact page or write to legal@saarvyn.test."] },
    ],
  },
  cookies: {
    title: "Cookie policy",
    intro:
      "SAARVYN uses only cookies that are essential for the service. There are no analytics or advertising cookies, so there is no consent banner.",
    sections: [
      {
        h: "Cookies we set",
        table: [
          ["sar_rt", "Keeps you signed in. httpOnly, sent only to the sign in endpoints."],
          ["sar_csrf", "Protects sign in requests from cross site forgery."],
          ["sar_theme", "Remembers light or dark theme."],
          ["sar_cookie_ok", "Remembers that you saw the essential cookies notice."],
        ],
      },
      {
        h: "Local storage",
        p: [
          "The landing page remembers that you have seen its short intro and whether you turned its sound off. The agent app stores pending actions on the device while offline.",
        ],
      },
      { h: "Managing cookies", p: ["You can delete cookies in your browser. You will be signed out."] },
    ],
  },
  refunds: {
    title: "Cancellation and refunds",
    intro: "Customers pay SAARVYN nothing, so SAARVYN issues no customer refunds.",
    sections: [
      { h: "Product refunds", p: ["Refunds for products are handled by the seller or marketplace you bought from."] },
      {
        h: "Cash on delivery",
        p: ["Cash and UPI collected on delivery are remitted to the partner every week after evening reconciliation."],
      },
      {
        h: "Partner credits",
        p: [
          "Partners receive service level credits as set out in their agreement, applied automatically on the monthly invoice.",
        ],
      },
    ],
  },
  "data-requests": {
    title: "Data requests",
    intro:
      "Use this form to access, correct or erase your data, withdraw consent, or raise a grievance. We confirm your identity with a code sent to your email.",
    sections: [],
  },
  accessibility: {
    title: "Accessibility statement",
    intro: "We aim to meet the Web Content Accessibility Guidelines 2.2 at level AA across SAARVYN.",
    sections: [
      {
        h: "What we do",
        list: [
          "Full keyboard navigation with visible focus and a skip link.",
          "Every map has a list view and every chart has a data table.",
          "Status changes such as scan results are announced to screen readers.",
          "Touch targets are at least 44 pixels, 48 in the agent app.",
          "We respect reduced motion and your text size.",
        ],
      },
      {
        h: "Known limitations",
        list: [
          "Map tiles themselves are images; use the list view for the same information.",
          "Camera scanning needs a camera; typing the code always works and is logged for audit.",
        ],
      },
      {
        h: "Contact",
        p: ["Tell us about a problem at accessibility@saarvyn.test. We reply within five working days."],
      },
    ],
  },
};
