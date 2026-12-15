export type Interval = { from: string; through: string }
export function utcBounds({ from, through }: Interval) {
  return {
    start: Date.parse(from + "T00:00:00Z"),
    end: Date.parse(through + "T00:00:00Z") + 86400000,
  }
}
