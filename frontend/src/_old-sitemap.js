import { LEGAL } from "@/components/public/legal-content.js";
const site = import.meta.env.VITE_SITE_URL ?? "http://localhost:3000";
export default function sitemap() {
  return [
    { url: `${site}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${site}/contact` },
    ...Object.keys(LEGAL).map((s) => ({ url: `${site}/legal/${s}` })),
  ];
}
