import { describe, expect, it } from "vitest";
import { parseCsv } from "@/lib/csv.js";
import { addDays, money, pct, windowLabel, words } from "@/lib/format.js";
import { strength } from "@/components/public/password-set.jsx";
describe("format helpers", () => {
  it("formats paise as Indian rupees", () => {
    expect(money(12345600)).toContain("1,23,456");
    expect(money(null)).toBe("—");
  });
  it("formats percentages and words", () => {
    expect(pct(0.9625)).toBe("96.3%");
    expect(pct(null)).toBe("—");
    expect(words("OUT_FOR_DELIVERY")).toBe("Out for delivery");
    expect(windowLabel("W2")).toBe("12 PM to 3 PM");
  });
  it("adds days across months", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});
describe("CSV parser", () => {
  it("handles quotes, escaped quotes, CRLF and blank lines", () => {
    const rows = parseCsv('a,b,c\r\n"x, y","say ""hi""",3\n\n4,5,6');
    expect(rows).toEqual([
      ["a", "b", "c"],
      ["x, y", 'say "hi"', "3"],
      ["4", "5", "6"],
    ]);
  });
});
describe("password strength", () => {
  it("rates weak and strong passwords", () => {
    expect(strength("")).toBe(0);
    expect(strength("short")).toBe(0);
    expect(strength("longenoughpassword")).toBeLessThan(strength("Long3nough!Pass#word"));
    expect(strength("Long3nough!Pass#word")).toBe(4);
  });
});
