// params/fingerprint.ts settingsHash: what counts as another state of a photo, for the export check (lr_audit_exports).

import { describe, expect, it } from "vitest";
import { settingsHash } from "../src/params/index.js";

const sky = (digest: string, more: Record<string, unknown> = {}) => ({
  Exposure2012: 1,
  MaskGroupBasedCorrections: [{ CorrectionName: "Sky", LocalExposure2012: -0.1, CorrectionReferenceX: 0.5, CorrectionMasks: [{ What: "Mask/Image", MaskSubType: 2, MaskDigest: digest, ...more }], ...more }],
});

describe("settingsHash", () => {
  it("takes an AI mask that Lightroom has computed meanwhile as unchanged", () => {
    expect(settingsHash(sky("B", { ErrorReason: 0, ReferencePoint: "0.4 0.2", CorrectionReferenceX: 0.4 }))).toBe(settingsHash(sky("A")));
  });
  it("sees a mask's slider, a mask more or less, and the photo's own sliders", () => {
    const was = settingsHash(sky("A"));
    const { MaskGroupBasedCorrections: _masks, ...none } = sky("A");
    expect([settingsHash(sky("A", { LocalExposure2012: -0.2 })), settingsHash(none), settingsHash({ ...sky("A"), Exposure2012: 1.1 })]).not.toContain(was);
  });
});
