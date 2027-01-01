import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { fillDays } from "./charts";
import { RiskBadge, RiskScale, scalePosition } from "./risk";

test("each category is named in words, not only by colour", () => {
  render(<><RiskBadge category="low" /><RiskBadge category="moderate" /><RiskBadge category="high" /><RiskBadge category={null} /></>);
  for (const word of ["Low", "Moderate", "High", "Not assessed"]) expect(screen.getByText(word)).toBeVisible();
});

test("the risk scale describes itself to screen readers", () => {
  render(<RiskScale probability={0.123} low={0.1} high={0.2} thresholds={{ moderate: 0.05, high: 0.15 }} />);
  expect(screen.getByRole("img")).toHaveAccessibleName("Predicted probability 12.3%, range 10.0% to 20.0%. Moderate starts at 5.0%, high at 15.0%.");
});

test("scale positions stay ordered and inside the track", () => {
  const at = [-1, 0, 0.05, 0.15, 0.9, 1, 2].map(scalePosition);
  expect(at).toEqual([...at].sort((a, b) => a - b));
  expect(at[0]).toBe(0);
  expect(at.at(-1)).toBe(100);
});

test("days without assessments appear as zero, not as a jump between dates", () => {
  const day = (date: string, low: number) => ({ date, low, moderate: 0, high: 0, assessed: low, mean_probability: 0.1 });
  const filled = fillDays([day("2026-12-30", 2), day("2027-01-02", 3)]);
  expect(filled.map((d) => [d.date, d.low])).toEqual([["2026-12-30", 2], ["2026-12-31", 0], ["2027-01-01", 0], ["2027-01-02", 3]]);
});
