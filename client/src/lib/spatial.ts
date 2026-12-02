import type { BBox, Stroke } from '../types';

/** Simple spatial hash: maps world-space grid cells to stroke ids. */
export class SpatialIndex {
  private cellSize: number;
  private cells = new Map<string, Set<string>>();

  constructor(cellSize = 1000) {
    this.cellSize = cellSize;
  }

  private key(cx: number, cy: number) {
    return `${cx},${cy}`;
  }

  clear() {
    this.cells.clear();
  }

  add(stroke: Stroke) {
    const b = stroke.bbox;
    if (!b) return;
    const minCx = Math.floor(b.minX / this.cellSize);
    const maxCx = Math.floor(b.maxX / this.cellSize);
    const minCy = Math.floor(b.minY / this.cellSize);
    const maxCy = Math.floor(b.maxY / this.cellSize);
    // Guard against pathological boxes filling the whole index.
    if ((maxCx - minCx) * (maxCy - minCy) > 100000) return;
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const k = this.key(cx, cy);
        let set = this.cells.get(k);
        if (!set) { set = new Set(); this.cells.set(k, set); }
        set.add(stroke.id);
      }
    }
  }

  query(bbox: BBox): Set<string> {
    const result = new Set<string>();
    const minCx = Math.floor(bbox.minX / this.cellSize);
    const maxCx = Math.floor(bbox.maxX / this.cellSize);
    const minCy = Math.floor(bbox.minY / this.cellSize);
    const maxCy = Math.floor(bbox.maxY / this.cellSize);
    if ((maxCx - minCx) * (maxCy - minCy) > 100000) return result;
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const set = this.cells.get(this.key(cx, cy));
        if (set) for (const id of set) result.add(id);
      }
    }
    return result;
  }
}