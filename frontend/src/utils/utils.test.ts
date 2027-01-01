import { expect, test } from "vitest";
import { segments, validateFile } from "@/features/documents";
import { ageOn } from "@/features/PatientForm";
import type { Reading } from "@/types/api";
import { cn, featureName, reading } from "./format";
import { flowsheet, groupByCode, latestByCode, rangeFlag } from "./readings";

const row = (code: string, value: number, extra: Partial<Reading> = {}) => ({ id: `${code}${value}`, code, value, ref_low: 10, ref_high: 20, ...extra }) as Reading;

test("the newest reading of each kind is kept, in clinical order", () => {
  const rows = [row("diastolic_bp", 1), row("systolic_bp", 2), row("systolic_bp", 3), row("urea", 4), row("albumin", 5)];
  expect(latestByCode(rows).map((r) => r.value)).toEqual([2, 1, 4, 5]);
  expect(groupByCode(rows).map((g) => g.length)).toEqual([2, 1, 1, 1]);
});

test("range flags treat the limits as normal and a missing limit as unknown", () => {
  expect([9, 10, 20, 21].map((v) => rangeFlag(row("x", v)))).toEqual(["below", null, null, "above"]);
  expect(rangeFlag(row("x", 99, { ref_high: null }))).toBeNull();
});

test("age changes on the birthday", () => {
  expect(ageOn("1960-06-15", new Date(2026, 5, 14))).toBe(65);
  expect(ageOn("1960-06-15", new Date(2026, 5, 15))).toBe(66);
});

test("highlighting never loses or repeats document text", () => {
  const text = "Known asthma, on salbutamol.";
  const parts = segments(text, [
    { id: "b", start_char: 17, end_char: 27 },
    { id: "a", start_char: 6, end_char: 12 },
    { id: "overlap", start_char: 8, end_char: 20 },
  ]);
  expect(parts.map((p) => p.text).join("")).toBe(text);
  expect(parts.filter((p) => p.id).map((p) => p.text)).toEqual(["asthma", "salbutamol"]);
});

test("upload checks catch wrong, large, empty and missing files", () => {
  const big = new File(["x"], "a.pdf");
  Object.defineProperty(big, "size", { value: 11 * 1024 * 1024 });
  expect(validateFile(new File(["x"], "NOTE.TXT"))).toBeUndefined();
  expect(validateFile(new File(["x"], "a.exe"))).toMatch(/PDF, TXT/);
  expect(validateFile(big)).toMatch(/10 MB/);
  expect(validateFile(new File([], "a.txt"))).toMatch(/empty/);
  expect(validateFile(undefined)).toBe("Choose a file");
});

test("the flowsheet puts the newest time first and leaves gaps empty", () => {
  const at = (code: string, value: number, observed_at: string) => row(code, value, { observed_at });
  const sheet = flowsheet([at("urea", 3, "2026-12-30T10:00:00Z"), at("urea", 2, "2026-12-29T10:00:00Z"), at("albumin", 9, "2026-12-29T10:00:00Z"), at("urea", 1, "2026-12-28T10:00:00Z")], 2);
  expect(sheet.times).toEqual(["2026-12-30T10:00:00Z", "2026-12-29T10:00:00Z"]);
  expect(sheet.total).toBe(3);
  const cells = Object.fromEntries(sheet.rows.map((r) => [r.first.code, r.cells.map((c) => c?.value)]));
  expect(cells).toEqual({ urea: [3, 2], albumin: [undefined, 9] });
});

test("model inputs and units read as clinical text", () => {
  expect(featureName("spo2_change_24h")).toBe("Oxygen saturation, 24 h change");
  expect(featureName("heart_rate")).toBe("Heart rate");
  expect([reading(98, "%"), reading(296, "10^9/L"), reading(0, "yes/no")]).toEqual(["98%", "296 10⁹/L", "No"]);
});

test("a class passed to a component replaces its default size", () => {
  expect(cn("h-control text-sm", "h-auto text-2xs")).toBe("h-auto text-2xs");
});
