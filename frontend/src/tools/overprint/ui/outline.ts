/** A lane's energy as one filled outline, `n` quarter bars wide. */
export function outline(value: (i: number) => number, n: number): string {
  const top: string[] = [];
  const bottom: string[] = [];
  for (let i = 0; i < n; i++) {
    const h = Math.max(0.02, value(i)) / 2;
    top.push(`L${i} ${(0.5 - h).toFixed(3)}L${i + 0.85} ${(0.5 - h).toFixed(3)}`);
    bottom.unshift(`L${i + 0.85} ${(0.5 + h).toFixed(3)}L${i} ${(0.5 + h).toFixed(3)}`);
  }
  return `M0 .5${top.join("")}${bottom.join("")}Z`;
}
