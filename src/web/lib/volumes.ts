// Which volume numbers of a series are in the library and which are missing. No imports: Node tests load this file directly.

export interface VolumeSlot { n: number; id: string | null }

/**
 * Whole volume numbers only (1, 2, 3 …). Extras like 1.5 or 2.5 never count as a gap and never fill one.
 * Returns null when there is nothing meaningful to show (fewer than two numbered volumes, or numbers that aren't a plain run of volumes).
 */
export function volumeSlots(volumes: { id: string; seriesIndex: number | null }[]): { slots: VolumeSlot[]; missing: number[]; extras: number } | null {
  const whole = volumes.filter((v) => v.seriesIndex !== null && Number.isInteger(v.seriesIndex) && v.seriesIndex >= 0);
  if (whole.length < 2) return null;
  const nums = whole.map((v) => v.seriesIndex as number);
  const lo = Math.min(...nums) === 0 ? 0 : 1, hi = Math.max(...nums);
  if (hi > 200) return null; // not volume numbers (a year, an ISBN fragment …)
  const byNum = new Map<number, string>();
  for (const v of whole) if (!byNum.has(v.seriesIndex as number)) byNum.set(v.seriesIndex as number, v.id);
  const slots: VolumeSlot[] = [];
  for (let n = lo; n <= hi; n++) slots.push({ n, id: byNum.get(n) ?? null });
  return { slots, missing: slots.filter((s) => !s.id).map((s) => s.n), extras: volumes.length - whole.length };
}

/** "3", "5–7": consecutive missing numbers joined into ranges. */
export function ranges(nums: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < nums.length; i++) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j]! + 1) j++;
    out.push(j > i ? `${nums[i]}–${nums[j]}` : String(nums[i]));
    i = j;
  }
  return out.join(", ");
}
