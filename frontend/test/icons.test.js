import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Ph } from "../src/components/ui/icons.js";

/** Every icon the app refers to must be exported, or the page crashes when it renders. */
describe("icons", () => {
  it("exports every Ph.* icon and every nav icon used in the source", () => {
    const used = new Set();
    const walk = (d) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.jsx?$/.test(f)) {
          const s = readFileSync(p, "utf8");
          for (const m of s.matchAll(/Ph\.([A-Z][A-Za-z0-9]*)/g)) used.add(m[1]);
          for (const m of s.matchAll(/icon: "([A-Z][A-Za-z0-9]*)"/g)) used.add(m[1]);
        }
      }
    };
    walk(join(import.meta.dirname, "..", "src"));
    expect([...used].filter((n) => !Ph[n])).toEqual([]);
  });
});
