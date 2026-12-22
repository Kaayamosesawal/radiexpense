/** Who owes what. `rows` = [{ key, gross }]; shares[key][i] = how many shares guest i has of that line.
 *  A line nobody claimed is shared equally. Whole shillings, and the parts always add up to the bill. */
export function guestTotals(rows, n, shares) {
  const totals = Array(n).fill(0);
  for (const { key, gross } of rows) {
    let w = Array.from({ length: n }, (_, i) => shares[key]?.[i] || 0);
    if (!w.some(Boolean)) w = w.map(() => 1);
    const sum = w.reduce((a, b) => a + b, 0);
    const part = w.map((x) => Math.floor((gross * x) / sum));
    let left = gross - part.reduce((a, b) => a + b, 0);
    // spare shillings go to the guest who owes least so far
    w.map((x, i) => i).filter((i) => w[i]).sort((a, b) => totals[a] - totals[b]).forEach((i) => { if (left > 0) { part[i]++; left--; } });
    part.forEach((x, i) => { totals[i] += x; });
  }
  return totals;
}
