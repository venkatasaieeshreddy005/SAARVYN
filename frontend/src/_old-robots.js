const site = import.meta.env.VITE_SITE_URL ?? "http://localhost:3000";
export default function robots() {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/legal/", "/contact"],
      disallow: [
        "/track",
        "/g/",
        "/login",
        "/admin",
        "/branch",
        "/warehouse",
        "/agent",
        "/support",
        "/partner",
        "/app",
        "/account",
        "/invite",
        "/reset",
      ],
    },
    sitemap: `${site}/sitemap.xml`,
  };
}
