// The crop and Transform keys lr_set_develop_settings writes by the photo's uuid, without opening it in Develop
// (sdk-passthrough.ts, issue #500). They have no canonical name, as they are geometry and no look, so they counted as
// `unranged` and each such write opened the photo. lr_crop writes its crops by uuid already (mcp\tools-crop.ts).
//
// A value outside these is not refused: it goes through Develop as before, where Lightroom decides. So does one edge of a
// crop given without the opposite one, since whether the two make a box depends on what the photo has.
//
// A crop at an angle that reaches outside the photo is not caught here: that takes the photo's size. By uuid Lightroom 16.1
// stores it as given and shows a smaller crop of the same shape; in Develop it stores the smaller one, which the tool answers
// as not_taken [handle: the pull request for #500, "Checked in Lightroom"].

type Range = { min: number; max: number } | { only: readonly number[] };

/** The sliders' ends in the Transform panel, the crop's edges in shares of the photo, its angle as crop-frame.ts takes it. */
const GEOMETRY: Readonly<Record<string, Range>> = {
  CropLeft: { min: 0, max: 1 },
  CropRight: { min: 0, max: 1 },
  CropTop: { min: 0, max: 1 },
  CropBottom: { min: 0, max: 1 },
  CropAngle: { min: -45, max: 45 },
  CropConstrainToWarp: { only: [0, 1] },
  // Off and Auto. Full, Level and Vertical were not tried by uuid; Guided needs its guides (upright.ts).
  PerspectiveUpright: { only: [0, 1] },
  PerspectiveVertical: { min: -100, max: 100 },
  PerspectiveHorizontal: { min: -100, max: 100 },
  PerspectiveRotate: { min: -10, max: 10 },
  PerspectiveAspect: { min: -100, max: 100 },
  PerspectiveScale: { min: 50, max: 150 },
  PerspectiveX: { min: -100, max: 100 },
  PerspectiveY: { min: -100, max: 100 },
};

const SIDES = [["CropLeft", "CropRight"], ["CropTop", "CropBottom"]] as const;

/** Whether `value` of `key` can be written without opening the photo in Develop; `all`: every setting of the same write. */
export function geometryInRange(key: string, value: number, all: Readonly<Record<string, unknown>>): boolean {
  const range = Object.hasOwn(GEOMETRY, key) ? GEOMETRY[key] : undefined;
  if (!range) return false;
  if ("only" in range) return range.only.includes(value);
  if (value < range.min || value > range.max) return false;
  const sides = SIDES.find(([low, high]) => key === low || key === high);
  if (!sides) return true;
  const [low, high] = [all[sides[0]], all[sides[1]]];
  return typeof low === "number" && typeof high === "number" && low < high;
}
