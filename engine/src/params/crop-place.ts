// Where a crop of a given shape goes (GitHub issue #363): the largest box of that shape in the picture as it is shown now, centered,
// and moved no further than it takes to keep a subject inside. In 0-1 of the preview, as the subject's box is read from it;
// crop-frame.ts cropInView turns the result into Lightroom's keys.

import type { UprightBox } from "./crop-frame.js";

/** Room kept around the subject where there is some, as a share of the crop's side [inference]. */
const ROOM = 0.03;

export type PlacedCrop = { box: UprightBox; /** The shape cannot hold the whole subject. */ subject_cut: boolean };

/** One axis, the picture being 1 long: where a crop `side` long starts. */
function start(side: number, from: number, length: number): number {
  const inside = (v: number): number => Math.min(1 - side, Math.max(0, v));
  const centered = (1 - side) / 2;
  if (length >= side) return inside(from + length / 2 - side / 2);
  const room = Math.min(ROOM * side, (side - length) / 2);
  // The crop must start before the subject, less the room, and end after it, with the room.
  return inside(Math.min(from - room, Math.max(from + length + room - side, centered)));
}

/** `ratio`: the crop's width / height; `aspect`: the picture's, in pixels. */
export function placeCrop(ratio: number, aspect: number, subject?: UprightBox): PlacedCrop {
  const [w, h] = ratio < aspect ? [ratio / aspect, 1] : [1, aspect / ratio];
  const s = subject ?? { x: 0.5, y: 0.5, w: 0, h: 0 };
  return { box: { x: start(w, s.x, s.w), y: start(h, s.y, s.h), w, h }, subject_cut: s.w > w + 1e-9 || s.h > h + 1e-9 };
}

/** The shapes a person asks for by name, the tallest first. */
const COMMON = ["9:16", "2:3", "3:4", "4:5", "1:1", "5:4", "4:3", "7:5", "3:2", "16:10", "16:9", "2:1", "21:9"].map((name) => {
  const [w, h] = name.split(":").map(Number) as [number, number];
  return { name, ratio: w / h };
});

/**
 * In place of a shape that cuts the subject: the common shape nearest to it that keeps the subject whole, so the widest one for a
 * shape too wide, the tallest for one too tall; with room around the subject where a shape has it. Null: no common shape does.
 */
export function wholeShape(ratio: number, aspect: number, subject: UprightBox): string | null {
  const { box } = placeCrop(ratio, aspect, subject);
  const tooWide = subject.h > box.h;
  const nearest = tooWide ? COMMON.filter((c) => c.ratio < ratio).reverse() : COMMON.filter((c) => c.ratio > ratio);
  const holds = (c: { ratio: number }, room: number): boolean => {
    const { w, h } = placeCrop(c.ratio, aspect).box;
    return subject.w <= w * (1 - 2 * room) + 1e-9 && subject.h <= h * (1 - 2 * room) + 1e-9;
  };
  return (nearest.find((c) => holds(c, ROOM)) ?? nearest.find((c) => holds(c, 0)))?.name ?? null;
}
