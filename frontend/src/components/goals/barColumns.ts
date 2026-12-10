/* Geometry shared by the Goals bar charts (GoalHistory, WeeklyProgress): a
   flex row of equal columns with a fixed gap, inside an h-24 box with pt-5. */

/** The plot starts 20 px down (pt-5) and is 76 px tall (h-24 = 96 px). */
export const PLOT_TOP = 20
export const PLOT_H = 76

/** Centre x and width of column i of n in a row `width` px wide with `gap` px between columns. */
export function columnAnchorX(i: number, n: number, width: number, gap: number) {
  const w = Math.max(0, (width - (n - 1) * gap) / n)
  return { x: i * (w + gap) + w / 2, w }
}
