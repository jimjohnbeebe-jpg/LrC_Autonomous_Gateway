// The numbers of lr_summarize_develop_settings (issue #309, src\params\settings-summary.ts).

import { expect, it } from "vitest";
import { summarizeSettings, type SettingsRecord } from "../src/params/index.js";

const rec = (iso: number | null, settings: SettingsRecord["settings"], extra: Partial<SettingsRecord> = {}): SettingsRecord => ({ camera: "Z 8", iso, pipeline: "raw", settings, ...extra });

it("gives median, min, max and count per camera, pipeline and ISO bucket, the largest group first", () => {
  const out = summarizeSettings([
    rec(64, { exposure: 1, contrast: 0, camera_profile: "Adobe Color", "lens.enable": true }),
    rec(400, { exposure: -0.5, contrast: 0, texture: 10 }),
    rec(100, { exposure: 0.1, contrast: 0 }),
    rec(200, { exposure: 0.3, contrast: 0 }),
    rec(401, { exposure: 2 }),
    rec(64, { temperature: 10 }, { pipeline: "rendered" }),
  ]);
  expect(out.map((g) => [g.iso, g.pipeline, g.photos])).toEqual([["1-400", "raw", 4], ["1-400", "rendered", 1], ["401-1600", "raw", 1]]);
  // An even count: the mean of the middle two. contrast is 0 everywhere, the profile and the switch are no numbers.
  expect(out[0]?.settings).toEqual({ exposure: { median: 0.2, min: -0.5, max: 1, count: 4 }, texture: { median: 10, min: 10, max: 10, count: 1 } });
});

it("says when many photos share a value, and when a group is mostly of one date (issue #328)", () => {
  const shoot = Array.from({ length: 31 }, (_, i) => rec(100, { dehaze: i < 20 ? 61 : i - 20 }, { day: i < 26 ? 9000 : 9000 + i }));
  expect(summarizeSettings(shoot)[0]).toMatchObject({ settings: { dehaze: { median: 61, max: 61, count: 31, most_common: 61, same: 20 } }, capture_dates: { dates: 6, largest: 26, mostly_one_date: true } });
  const spread = [rec(100, { dehaze: 1 }, { day: 1 }), rec(100, { dehaze: 2 }, { day: 2 }), rec(100, { dehaze: 3 })];
  expect(summarizeSettings(spread)[0]).toMatchObject({ settings: { dehaze: { median: 2, min: 1, max: 3, count: 3 } }, capture_dates: { dates: 2, largest: 1, mostly_one_date: false, unknown: 1 } });
  expect(summarizeSettings(spread)[0]?.settings["dehaze"]).not.toHaveProperty("same");
});

it("puts each ISO in its bucket and a missing one in unknown", () => {
  const buckets = [1, 1600, 1601, 6400, 6401, null, 0].map((iso) => summarizeSettings([rec(iso, {})])[0]?.iso);
  expect(buckets).toEqual(["1-400", "401-1600", "1601-6400", "1601-6400", "6401+", "unknown", "unknown"]);
  expect(summarizeSettings([])).toEqual([]);
});
