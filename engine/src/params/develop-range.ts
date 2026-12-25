// What lr_get_develop_range asks LrDevelopController about (issue #309): each numeric canonical slider with the
// parameter names to try and this engine's static range. The controller's names are the raw pipeline's SDK keys
// without "2012" ("Exposure", "Temperature") [handle: D:\Developer\LightRoom Classic Dev Kit\API Reference\modules\
// LrDevelopController.html, parameter list]; the key itself is tried second (upstream retries without the suffix,
// the other way round [upstream claim: Automaat/lightroom-mcp c1cda03, plugin\LightroomMCP.lrplugin\
// HandlerDevelopRange.lua]). Which name Lightroom takes is [unverified].

import type { ParamMap } from "./map.js";
import { ParamError } from "./param-error.js";
import type { Pipeline } from "./pipeline.js";

export type RangeParam = { name: string; candidates: string[]; min: number; max: number };

/** The sliders `names` asks for (default: every numeric canonical one). Throws ParamError for a name that is none. */
export function rangeParams(map: ParamMap, pipeline: Pipeline, names?: readonly string[]): RangeParam[] {
  const wanted = names ?? map.names().filter((n) => map.spec(n, pipeline)?.kind === "number");
  return wanted.map((name) => {
    const spec = map.spec(name, pipeline);
    if (spec?.kind !== "number") throw new ParamError("unknown_parameter", `"${name}" is not a numeric slider with a range (names as lr_step takes them)`, name);
    const key = map.sdkKey(name, "raw") as string; // the controller has one name for both pipelines' white balance
    return { name, candidates: [...new Set([key.replace(/2012$/, ""), key])], min: spec.min, max: spec.max };
  });
}
