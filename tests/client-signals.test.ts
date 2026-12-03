import test from "node:test";
import assert from "node:assert/strict";
import {
  computeNps,
  deviceFromUserAgent,
  npsCategory,
  percentile,
  sanitizePath,
  summarizeVitals,
  vitalRating,
} from "../src/lib/client-signals";

test("vitels: rating thresholds follow Google guidance", () => {
  assert.equal(vitalRating("LCP", 2400), "good");
  assert.equal(vitalRating("LCP", 3000), "needs-improvement");
  assert.equal(vitalRating("LCP", 4500), "poor");
  assert.equal(vitalRating("CLS", 0.05), "good");
  assert.equal(vitalRating("CLS", 0.2), "needs-improvement");
  assert.equal(vitalRating("CLS", 0.3), "poor");
  assert.equal(vitalRating("INP", 200), "good");
  assert.equal(vitalRating("INP", 501), "poor");
});

test("vitels: percentile uses nearest rank and ignores invalid values", () => {
  assert.equal(percentile([100, 200, 300, 400], 75), 300);
  assert.equal(percentile([10], 75), 10);
  assert.equal(percentile([], 75), null);
  assert.equal(percentile([Number.NaN, 5, 10], 50), 5);
});

test("vitels: summary returns p75, rating and sample count per metric", () => {
  const summary = summarizeVitals([
    { name: "LCP", value: 2000 },
    { name: "LCP", value: 3000 },
    { name: "LCP", value: 5000 },
    { name: "CLS", value: 0.05 },
    { name: "UNKNOWN", value: 1 },
  ]);
  const lcp = summary.find((item) => item.name === "LCP");
  const cls = summary.find((item) => item.name === "CLS");
  assert.deepEqual(lcp, { name: "LCP", p75: 5000, rating: "poor", samples: 3, unit: "ms" });
  assert.deepEqual(cls, { name: "CLS", p75: 0.05, rating: "good", samples: 1, unit: "score" });
});

test("nps: categories and score calculation", () => {
  assert.equal(npsCategory(10), "PROMOTER");
  assert.equal(npsCategory(8), "PASSIVE");
  assert.equal(npsCategory(5), "DETRACTOR");
  assert.equal(computeNps([10, 9, 8, 5]), 25);
  assert.equal(computeNps([]), null);
});

test("client signals: device classification and safe path", () => {
  assert.equal(deviceFromUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)"), "mobile");
  assert.equal(deviceFromUserAgent("Mozilla/5.0 (iPad; CPU OS 17_0)"), "tablet");
  assert.equal(deviceFromUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), "desktop");
  assert.equal(sanitizePath("https://example.com/pricing?plan=pro"), "/pricing?plan=pro");
  assert.equal(sanitizePath("not a url"), "not a url");
  assert.equal(sanitizePath(null), null);
});
