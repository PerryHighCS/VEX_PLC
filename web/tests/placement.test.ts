import { describe, expect, it } from 'vitest';
import { placeList } from '../src/editor/placement';

const viewport = { width: 800, height: 600 };
const list = { width: 200, height: 180 };
/** The list's box, as placed. */
const box = (place: ReturnType<typeof placeList>) => ({ top: place.top, bottom: place.top + place.maxHeight });

describe('placeList', () => {
  it('opens below the anchor at full height when it fits', () => {
    expect(placeList({ top: 100, bottom: 140, left: 50 }, list, viewport)).toEqual({ top: 144, left: 50, maxHeight: 180 });
  });
  it('opens above when it does not fit below and there is more room above', () => {
    expect(placeList({ top: 500, bottom: 540, left: 50 }, list, viewport)).toEqual({ top: 316, left: 50, maxHeight: 180 });
  });
  it('takes the roomier side and scrolls inside when neither side fits', () => {
    expect(placeList({ top: 100, bottom: 140, left: 50 }, { width: 200, height: 900 }, viewport))
      .toEqual({ top: 144, left: 50, maxHeight: 452 });
    expect(placeList({ top: 400, bottom: 440, left: 50 }, { width: 200, height: 900 }, viewport))
      .toEqual({ top: 4, left: 50, maxHeight: 392 });
  });
  it('stays inside the viewport when less than 80 px is free on either side', () => {
    const short = { width: 800, height: 150 };
    for (const anchor of [{ top: 50, bottom: 110, left: 10 }, { top: 60, bottom: 90, left: 10 }, { top: 70, bottom: 140, left: 10 }]) {
      const place = placeList(anchor, list, short);
      expect(place.maxHeight).toBeLessThan(80);
      expect(box(place).top).toBeGreaterThanOrEqual(4);
      expect(box(place).bottom).toBeLessThanOrEqual(short.height - 4);
    }
    // No room at all: an empty height, still inside the viewport, never negative.
    const none = placeList({ top: 2, bottom: 148, left: 10 }, list, { width: 800, height: 150 });
    expect(none.maxHeight).toBe(0);
    expect(none.top).toBeGreaterThanOrEqual(4);
    expect(none.top).toBeLessThanOrEqual(150 - 4);
  });
  it('keeps the list inside the viewport horizontally', () => {
    expect(placeList({ top: 100, bottom: 140, left: 700 }, list, viewport).left).toBe(596);
    expect(placeList({ top: 100, bottom: 140, left: -20 }, list, viewport).left).toBe(4);
  });
});
