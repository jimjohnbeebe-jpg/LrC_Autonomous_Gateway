// The arithmetic of lr_check_print_size (GitHub issue #422, print advice): whether a photo has enough pixels for a print of a
// given size, what Super Resolution would make of it, and the largest print. No Lightroom here.

/**
 * An eye of 20/20 separates two points one minute of arc apart [handle: https://en.wikipedia.org/wiki/Visual_acuity]; at a
 * distance d that is d * tan(1/60 degree), so pixels finer than 3438 / d per inch are not told apart [inference].
 */
const ACUITY = 1 / Math.tan(Math.PI / 180 / 60);
/** Photo papers and printers are fed 300 ppi as a rule, and more is not seen; under 150 a print looks soft to somebody who steps up to it; a stated distance may go lower [inference: the three figures]. */
const PPI = { most: 300, least: 150, stated: 72 } as const;
/** Super Resolution doubles the width and the height [handle: docs\reports\phase11\AI-PANELS-356.md "Numbers"]. */
export const SUPER_RESOLUTION = 2;
export const CM = 2.54;

export type Size = { width: number; height: number };
export type Verdict = "enough" | "super_resolution" | "too_few";
export type PrintCheck = {
  /** The print turned to the photo's own orientation, in inches. */
  print: Size;
  ppi: number;
  /** The share of the photo cut off to fill the paper, in %. */
  cut_pct: number;
  needed_ppi: number;
  /** For whom `needed_ppi` is: the distance the print is looked at, in inches. */
  distance: number;
  verdict: Verdict;
  /** Whether half the pixels each way (the photo without Super Resolution) would do. */
  enough_without: boolean;
  /** The largest print of the same shape at needed_ppi, in inches: with the pixels there are, and with twice as many each way. */
  largest: Size;
  largest_doubled: Size;
};

const tenth = (v: number): number => Math.round(v * 10) / 10;

/** `paper` and `distance` in inches; without a distance the print is taken to be looked at from as far as its diagonal, as people do to see all of it [inference]. */
export function printCheck(photo: Size, paper: Size, distance?: number): PrintCheck {
  const [long, short] = [Math.max(paper.width, paper.height), Math.min(paper.width, paper.height)];
  const print = photo.width >= photo.height ? { width: long, height: short } : { width: short, height: long };
  const ppi = Math.min(photo.width / print.width, photo.height / print.height);
  const used = (print.width * ppi * print.height * ppi) / (photo.width * photo.height);
  const seen = distance ?? Math.hypot(long, short);
  const needed = Math.round(Math.min(PPI.most, Math.max(distance === undefined ? PPI.least : PPI.stated, ACUITY / seen)));
  const at = (scale: number): Size => ({ width: tenth((print.width * ppi * scale) / needed), height: tenth((print.height * ppi * scale) / needed) });
  return {
    print,
    ppi: Math.round(ppi),
    cut_pct: tenth((1 - used) * 100),
    needed_ppi: needed,
    distance: tenth(seen),
    verdict: Math.round(ppi) >= needed ? "enough" : Math.round(ppi * SUPER_RESOLUTION) >= needed ? "super_resolution" : "too_few",
    enough_without: Math.round(ppi / SUPER_RESOLUTION) >= needed,
    largest: at(1),
    largest_doubled: at(SUPER_RESOLUTION),
  };
}

/**
 * Whether Super Resolution is on, from sizes alone: the cropped size then has four times the pixels its crop gives, while the
 * catalog's width and height stay [handle: docs\reports\phase11\AI-PANELS-356.md "Numbers"]. A straightened crop is off by
 * far less than the factor 2 asked for here [inference].
 */
export function doubled(cropped: Size, catalog: Size, share: number): boolean {
  return share > 0 && (cropped.width * cropped.height) / (catalog.width * catalog.height * share) > 2;
}
