import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  allocatePercentagesTo100,
  describeHistogramBin,
  formatChartDateTitle,
  formatChartHours,
  formatChartNumber,
  parseAnimatedMetric,
} from "./dashboard-charts.ts";

describe("dashboard-charts utilities", () => {
  it("allocatePercentagesTo100 sums to exactly 100 for integer rounding", () => {
    const equalThree = allocatePercentagesTo100([1, 1, 1], 0);
    assert.deepEqual(equalThree, [34, 33, 33]);
    assert.equal(
      equalThree.reduce((a, b) => a + b, 0),
      100
    );

    const roleMix = allocatePercentagesTo100([6, 2, 1, 1, 1], 0);
    assert.deepEqual(roleMix, [55, 18, 9, 9, 9]);
    assert.equal(
      roleMix.reduce((a, b) => a + b, 0),
      100
    );

    const withZeros = allocatePercentagesTo100([3, 0, 1, 0], 0);
    assert.deepEqual(withZeros, [75, 0, 25, 0]);
  });

  it("allocatePercentagesTo100 sums to exactly 100.0 for 1-decimal rounding", () => {
    const bins = allocatePercentagesTo100([2, 5, 34, 0, 0], 1);
    assert.deepEqual(bins, [4.9, 12.2, 82.9, 0, 0]);
    const sum = Number(bins.reduce((a, b) => a + b, 0).toFixed(1));
    assert.equal(sum, 100.0);

    const thirds = allocatePercentagesTo100([1, 1, 1], 1);
    assert.equal(Number(thirds.reduce((a, b) => a + b, 0).toFixed(1)), 100.0);
  });

  it("formats numbers and hours consistently", () => {
    assert.equal(formatChartNumber(197.4), "197.4");
    assert.equal(formatChartNumber(1234.56, 1), "1,234.6");
    assert.equal(formatChartHours(0), "0 h");
    assert.equal(formatChartHours(8), "8 h");
    assert.equal(formatChartHours(197.4), "197.4 h");
  });

  it("formats ISO dates, 3h slots, and month strings cleanly", () => {
    assert.equal(formatChartDateTitle("2026-11-19", "Nov 19"), "Thu, Nov 19, 2026");
    assert.equal(formatChartDateTitle("2026-12-08T09", "9a"), "9:00 AM – 12:00 PM");
    assert.equal(formatChartDateTitle("2026-11", "Nov '26"), "Nov 2026");
  });

  it("provides unambiguous histogram bin boundaries", () => {
    assert.deepEqual(describeHistogramBin("0–4h"), {
      shortLabel: ">0–4 h",
      rangeLabel: ">0 to 4 h",
      edgeRule: "0 < hours ≤ 4",
    });
    assert.deepEqual(describeHistogramBin("4–8h"), {
      shortLabel: ">4–8 h",
      rangeLabel: ">4 to 8 h",
      edgeRule: "4 < hours ≤ 8",
    });
    assert.deepEqual(describeHistogramBin("1k–3k"), {
      shortLabel: "1k–<3k h",
      rangeLabel: "1,000 to <3,000 h",
      edgeRule: "1,000 ≤ meter < 3,000",
    });
  });

  it("parses scalar numeric, hour, and percentage metrics while rejecting non-scalars", () => {
    assert.deepEqual(parseAnimatedMetric(38), {
      numericValue: 38,
      decimals: 0,
      suffix: "",
      isHours: false,
    });
    assert.deepEqual(parseAnimatedMetric("214.8 h"), {
      numericValue: 214.8,
      decimals: 1,
      suffix: " h",
      isHours: true,
    });
    assert.deepEqual(parseAnimatedMetric("1,234.5 h"), {
      numericValue: 1234.5,
      decimals: 1,
      suffix: " h",
      isHours: true,
    });
    assert.deepEqual(parseAnimatedMetric("0 h"), {
      numericValue: 0,
      decimals: 0,
      suffix: " h",
      isHours: true,
    });
    assert.deepEqual(parseAnimatedMetric("67%"), {
      numericValue: 67,
      decimals: 0,
      suffix: "%",
      isHours: false,
    });
    assert.equal(parseAnimatedMetric("3/5"), null);
    assert.equal(parseAnimatedMetric("—"), null);
    assert.equal(parseAnimatedMetric(Number.NaN), null);
  });
});
