/** 2 つの並びの中身が、同じ順に同じ値（===）か */
export function sameValues(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}
