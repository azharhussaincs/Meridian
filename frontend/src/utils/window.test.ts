import { expect, test } from "vitest";
import { inWindow } from "./window";

test("only an open admission within the original 48 hours can be active", () => {
  const start = "2026-01-01T15:05:00Z";
  const last = Date.parse(start) + 48 * 3600000;
  expect(inWindow(start, true, last - 1)).toBe(true);
  expect(inWindow(start, false, last - 1)).toBe(false);
  expect(inWindow(start, true, last)).toBe(false);
  expect(inWindow(start, true, Date.parse(start) - 1)).toBe(false);
});
