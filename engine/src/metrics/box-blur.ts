// A box average of one plane of pixels, for mask-matte.ts and mask-edges.ts: its cost does not grow with the radius.

/** The mean over a (2r + 1)-wide box along one axis; at an edge, over the part of the box inside the picture. */
function lines(src: Float32Array, count: number, length: number, lineStep: number, step: number, r: number): Float32Array {
  const out = new Float32Array(src.length);
  for (let line = 0; line < count; line++) {
    const base = line * lineStep;
    let sum = 0;
    let n = 0;
    for (let i = 0; i < Math.min(r, length); i++, n++) sum += src[base + i * step] as number;
    for (let i = 0; i < length; i++) {
      if (i + r < length) { sum += src[base + (i + r) * step] as number; n++; }
      if (i - r - 1 >= 0) { sum -= src[base + (i - r - 1) * step] as number; n--; }
      out[base + i * step] = sum / n;
    }
  }
  return out;
}

export function boxBlur(src: Float32Array, width: number, height: number, r: number): Float32Array {
  return lines(lines(src, height, width, width, 1, r), width, height, 1, width, r);
}
