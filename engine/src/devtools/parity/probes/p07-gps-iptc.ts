// P7 (issues #352, #359): can altitude and direction be written and cleared, what happens to them when the position
// moves or goes, and which IPTC fields does Lightroom keep, drop or change?

import type { ParityCheck } from "../check.js";
import type { Json } from "../../library-check.js";
import { JPEG, spike } from "../lab.js";

type Fields = Record<string, { before?: unknown; after?: unknown; error?: string }>;
const IPTC: Record<string, string | number> = {
  creatorJobTitle: "Photographer", creatorAddress: "1 Test Street", creatorCity: "Testville", creatorStateProvince: "OR", creatorPostalCode: "97000", creatorCountry: "Testland",
  creatorPhone: "555 0100", creatorEmail: "check@example.com", creatorUrl: "https://example.com",
  jobIdentifier: "AVG-1", instructions: "Check only", provider: "AVG credit", source: "AVG source", descriptionWriter: "AVG writer", dateCreated: "2020-02-03T04:05:06Z",
  event: "AVG event", personShown: "Ann Example", nameOfOrgShown: "Example Org", codeOfOrgShown: "EX", scene: "011000", iptcSubjectCode: "15000000", intellectualGenre: "Feature",
  modelReleaseStatus: "Not Applicable", modelReleaseID: "MR-1", propertyReleaseStatus: "Not Applicable", propertyReleaseID: "PR-1", modelAge: "30", minorModelAge: "Age 25 or Over", additionalModelInfo: "AVG model info",
  copyrightState: "copyrighted",
};

export const check: ParityCheck = {
  title: "GPS altitude and direction, and the IPTC fields Lightroom keeps",
  issues: [352, 359],
  run: async (kit) => {
    const [photo, other] = await kit.photos([JPEG, JPEG]);
    const uuid = photo!.uuid;
    const write = async (values: Json, clear: string[] = [], id = uuid): Promise<Fields> => {
      const a = await spike(kit, "metadata", { photo_uuid: id, values, clear });
      if (a["error"]) throw new Error(String(a["error"]));
      return a["fields"] as Fields;
    };
    const PLACE = ["gpsAltitude", "gpsImgDirection"];
    const now = async (): Promise<Json> => {
      // Reading without writing: a key given neither a value nor cleared is not touched, so ask the engine's own tool too.
      const meta = await kit.call("lr_get_metadata", { uuids: [uuid] });
      return { tool_gps: (meta["photos"] as Json[] | undefined)?.[0]?.["gps"] };
    };
    await kit.step("altitude and direction", async () => {
      kit.finding("altitude and direction written before any position", await write({ gpsAltitude: 123.5, gpsImgDirection: 271.1234 }));
      await kit.client.request("set_gps", { photo_uuid: uuid, latitude: 44.65, longitude: -120.25 }, { timeoutMs: 60_000 });
      const placed = await write({ gpsAltitude: 123.5, gpsImgDirection: 271.1234 });
      kit.finding("with a position", { fields: placed, ...(await now()) });
      await kit.client.request("set_gps", { photo_uuid: uuid, latitude: 45, longitude: -121 }, { timeoutMs: 60_000 });
      const negative = await write({ gpsAltitude: -12.25, gpsImgDirection: 400 });
      kit.finding("after the position moved (before), then altitude -12.25 and direction 400 (after)", negative);
      kit.finding("cleared with nil", await write({}, PLACE));
      await write({ gpsAltitude: 10, gpsImgDirection: 90 });
      await kit.client.request("set_gps", { photo_uuid: uuid, clear: true }, { timeoutMs: 60_000 });
      kit.finding("after the position was cleared (before), then nil (after)", await write({}, PLACE));
      return { checks: { "altitude is stored": Number(placed["gpsAltitude"]?.after) === 123.5 }, detail: null };
    });
    await kit.step("the IPTC fields", async () => {
      const got = await write(IPTC, [], other!.uuid);
      const kept = Object.keys(IPTC).filter((k) => String(got[k]?.after) === String(IPTC[k]));
      kit.finding("kept as written", kept);
      kit.finding("not kept as written", Object.fromEntries(Object.keys(IPTC).filter((k) => !kept.includes(k)).map((k) => [k, { wrote: IPTC[k], ...got[k] }])));
      const full = (f: Fields) => Object.fromEntries(Object.entries(f).filter(([, v]) => v.error !== undefined || (v.after !== undefined && v.after !== "")).map(([k, v]) => [k, v.error ?? v.after]));
      const texts = Object.keys(IPTC).filter((k) => k !== "copyrightState");
      kit.finding("not empty after nil", full(await write({}, Object.keys(IPTC), other!.uuid)));
      kit.finding("not empty after an empty text", full(await write(Object.fromEntries(texts.map((k) => [k, ""])), [], other!.uuid)));
      return { checks: { "some fields are kept": kept.length > 0 }, detail: null };
    });
  },
};
