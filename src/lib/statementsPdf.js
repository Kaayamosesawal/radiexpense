import { chipText } from './loanTerms.js';

// Financial statements PDF in the same design as profilePdf.js:
// orange RadiExpense header band with logo on page 1, slim brand bar on later pages,
// footer with "Powered by RadiExpense" and "Page X of Y" on every page.

const BRAND = [255, 107, 43];
const BRAND_TINT = [255, 247, 242];
const INK = [31, 41, 55];
const MUTED = [107, 114, 128];
const LINE = [229, 231, 235];
const WHITE = [255, 255, 255];
const C = { orange: [234, 88, 12], gray: [107, 114, 128], amber: [217, 119, 6], green: [22, 163, 74], red: [220, 38, 38], blue: [37, 99, 235] };
const W = 210, H = 297, M = 18;

const num = (n) => (n < 0 ? `(${Math.round(-n).toLocaleString('en-US')})` : Math.round(n || 0).toLocaleString('en-US'));
const ugx = (n) => `UGX ${num(n)}`;
const short = (n) => {
  const a = Math.abs(n);
  const s = a >= 1e9 ? `${+(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${+(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${Math.round(a / 1e3)}K` : String(Math.round(a));
  return n < 0 ? `-${s}` : s;
};
const stamp = (d) => `${d.toLocaleString('en-UG', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Kampala' })} EAT`;
const freqWord = (l) => (l.frequency === 'weekly' ? 'week' : l.frequency === 'biweekly' ? '2 weeks' : 'month');

async function loadLogo() {
  try {
    const blob = await (await fetch('/logo1.png')).blob();
    return await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(blob); });
  } catch { return null; }   // the PDF still works without the logo
}

/**
 * d: { businessName, tin, brn, lender, period, when, pl, bs, cf, loans, months, done, stats, spend, proposed }
 * stats: { avgSales, avgProfit, avgBefore, debtMonthly, cover, surplus, de, mixedFreq }
 */
export async function buildStatementsPdf(d) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const logo = await loadLogo();
  const { pl, bs, cf, stats } = d;
  let y = 0;

  const color = (c) => doc.setTextColor(c[0], c[1], c[2]);
  const font = (style, size) => { doc.setFont('helvetica', style); doc.setFontSize(size); };

  const firstHeader = () => {
    doc.setFillColor(...BRAND); doc.rect(0, 0, W, 34, 'F');
    let x = M;
    if (logo) {
      doc.setFillColor(...WHITE); doc.roundedRect(M, 7, 20, 20, 3, 3, 'F');
      try {
        const p = doc.getImageProperties(logo), box = 16, s = Math.min(box / p.width, box / p.height), iw = p.width * s, ih = p.height * s;
        doc.addImage(logo, p.fileType || 'PNG', M + (20 - iw) / 2, 7 + (20 - ih) / 2, iw, ih); x = M + 25;
      } catch { x = M; }
    }
    color(WHITE); font('bold', 20); doc.text('RadiExpense', x, 18);
    font('normal', 9); doc.text('POS, Inventory and Finance (Books)', x, 24.5);
    font('bold', 11); doc.text('FINANCIAL STATEMENTS', W - M, 17, { align: 'right' });
    font('normal', 8.5); doc.text(`Generated ${stamp(new Date())}`, W - M, 23, { align: 'right' });
    y = 46;
  };
  const nextPage = () => {
    doc.addPage(); doc.setFillColor(...BRAND); doc.rect(0, 0, W, 3, 'F');
    color(MUTED); font('normal', 8); doc.text(`RadiExpense  |  Financial Statements  |  ${d.businessName}`, M, 12); y = 22;
  };
  const room = (h) => { if (y + h > H - 22) nextPage(); };

  const para = (text, { size = 9.5, style = 'normal', c = INK, gap = 2 } = {}) => {
    font(style, size); color(c); const lh = size * 0.3528 * 1.45;
    doc.splitTextToSize(String(text ?? ''), W - 2 * M).forEach((line) => { room(lh); doc.text(line, M, y); y += lh; }); y += gap;
  };
  const bullet = (text) => {
    const size = 9.5, lh = size * 0.3528 * 1.45; font('normal', size); color(INK);
    doc.splitTextToSize(String(text), W - 2 * M - 6).forEach((line, i) => {
      room(lh); if (i === 0) { doc.setFillColor(...BRAND); doc.circle(M + 1.6, y - 1.1, 0.6, 'F'); }
      font('normal', size); color(INK); doc.text(line, M + 6, y); y += lh;
    }); y += 1.4;
  };
  const heading = (text, need = 30) => {
    room(need); y += 2; font('bold', 12); color(BRAND); doc.text(text, M, y); y += 2;
    doc.setDrawColor(...BRAND); doc.setLineWidth(0.5); doc.line(M, y, W - M, y); y += 6;
  };
  const legend = (items) => {
    let x = M; font('normal', 8); items.forEach(([name, c]) => {
      doc.setFillColor(...c); doc.rect(x, y - 2.4, 2.8, 2.8, 'F'); color(MUTED); doc.text(name, x + 4, y); x += 4 + doc.getTextWidth(name) + 6;
    }); y += 4;
  };

  // statement table rows
  const sHead = (t) => { room(12); y += 2; font('bold', 8); color(BRAND); doc.text(t.toUpperCase(), M, y); y += 5; };
  const sRow = (label, amount, { bold, indent, note } = {}) => {
    room(6.5);
    if (bold) { doc.setDrawColor(...LINE); doc.setLineWidth(0.3); doc.line(M, y - 4.2, W - M, y - 4.2); }
    font(bold ? 'bold' : 'normal', 9.5); color(indent ? MUTED : INK); doc.text(String(label), M + (indent ? 4 : 0), y);
    if (note) { const lw = doc.getTextWidth(String(label)); font('normal', 7.5); color(MUTED); doc.text(note, M + (indent ? 4 : 0) + lw + 2, y); }
    if (amount !== undefined) { font(bold ? 'bold' : 'normal', 9.5); color(INK); doc.text(num(amount), W - M, y, { align: 'right' }); }
    y += 6;
  };

  // vertical bar chart drawn with plain rectangles
  const barChart = (data, h = 52) => {
    room(h + 4);
    const x0 = M + 13, w = W - 2 * M - 13, top = y + 3, bottom = y + h - 6;
    const all = data.flatMap((g) => g.values), max = Math.max(0, ...all), min = Math.min(0, ...all), span = max - min || 1;
    const yOf = (v) => top + ((max - v) / span) * (bottom - top);
    doc.setLineWidth(0.2); font('normal', 6.5);
    for (let i = 0; i <= 4; i += 1) {
      const t = min + (span * i) / 4; doc.setDrawColor(...LINE); doc.line(x0, yOf(t), x0 + w, yOf(t)); color(MUTED); doc.text(short(t), x0 - 1.5, yOf(t) + 1, { align: 'right' });
    }
    doc.setDrawColor(156, 163, 175); doc.line(x0, yOf(0), x0 + w, yOf(0));
    const slot = w / data.length, gap = slot * 0.25, k = data[0].values.length, bw = (slot - gap) / k;
    data.forEach((g, i) => {
      g.values.forEach((v, j) => {
        const bx = x0 + i * slot + gap / 2 + j * bw, by = Math.min(yOf(v), yOf(0)), bh = Math.max(Math.abs(yOf(0) - yOf(v)), 0.3);
        doc.setFillColor(...(g.colors?.[j] || C.orange)); doc.rect(bx, by, Math.max(bw - 0.5, 0.5), bh, 'F');
        if (data.length <= 6) { font('bold', 7); color(INK); doc.text(short(v), bx + bw / 2, v >= 0 ? by - 1 : by + bh + 3, { align: 'center' }); font('normal', 6.5); }
      });
      font('normal', 7); color(MUTED); doc.text(g.label, x0 + i * slot + slot / 2, y + h - 1.5, { align: 'center' });
    });
    y += h + 2;
  };

  // ── Page 1: title block
  firstHeader();
  font('bold', 20); color(INK);
  doc.splitTextToSize(String(d.businessName || 'Business'), W - 2 * M).slice(0, 2).forEach((line) => { doc.text(line, M, y); y += 8; });
  font('bold', 11); color(INK); doc.text(`Financial statements: ${d.period || 'selected period'}${d.when ? ` (${d.when})` : ''}`, M, y); y += 5.5;
  font('normal', 9); color(MUTED);
  const prep = `Prepared ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}${d.lender ? ` for ${d.lender}` : ''}${d.tin ? `. TIN ${d.tin}` : ''}${d.brn ? `. BRN ${d.brn}` : ''}. All amounts in UGX.`;
  doc.splitTextToSize(prep, W - 2 * M).forEach((line) => { doc.text(line, M, y); y += 4.4; });
  y += 3;

  // summary boxes (3 x 2)
  const boxes = [
    ['Net sales', ugx(pl.netSales), null, INK], ['Gross profit', ugx(pl.grossProfit), `${pl.grossMargin.toFixed(1)}% margin`, INK],
    [pl.net >= 0 ? 'Net profit' : 'Net loss', ugx(pl.net), `${pl.netMargin.toFixed(1)}% margin`, pl.net >= 0 ? C.green : C.red],
    ['Closing cash & mobile money', ugx(cf.closing), null, INK], ['Total assets', ugx(bs.totalAssets), null, INK], ['Total liabilities', ugx(bs.totalLiabilities), `Debt to equity: ${stats.de}`, INK],
  ];
  const bw = (W - 2 * M - 8) / 3, bh = 18;
  boxes.forEach(([label, value, note, c], i) => {
    const col = i % 3, row = Math.floor(i / 3), bx = M + col * (bw + 4), by = y + row * (bh + 3);
    doc.setDrawColor(...LINE); doc.setLineWidth(0.3); doc.roundedRect(bx, by, bw, bh, 2, 2, 'S');
    font('bold', 7.5); color(MUTED); doc.text(label, bx + 3, by + 5);
    font('bold', 10.5); color(c); doc.text(value, bx + 3, by + 11);
    if (note) { font('normal', 7); color(MUTED); doc.text(note, bx + 3, by + 15.5); }
  });
  y += 2 * (bh + 3) + 2;

  // ── Charts
  heading('Income flow: where the money went');
  legend([['Income', C.orange], ['Costs', C.gray], ['Other expenses', C.amber], ['Profit', C.green], ['Loss', C.red]]);
  barChart([
    { label: 'Net sales', values: [pl.netSales], colors: [C.orange] }, { label: 'Cost of goods', values: [pl.cogs], colors: [C.gray] },
    { label: 'Expenses & other', values: [pl.opexTotal + pl.shrinkage + pl.cashShort + pl.interest], colors: [C.amber] },
    { label: pl.net >= 0 ? 'Net profit' : 'Net loss', values: [pl.net], colors: [pl.net >= 0 ? C.green : C.red] },
  ], 46);

  heading('Last 12 months: income, profit and loss');
  legend([['Net sales', C.orange], ['Profit', C.green], ['Loss', C.red]]);
  barChart(d.months.map((m) => ({ label: m.label, values: [m.sales, m.profit], colors: [C.orange, m.profit < 0 ? C.red : C.green] })), 52);
  if (d.done.length) para(`Completed months: average net sales ${ugx(stats.avgSales)}, average profit ${ugx(stats.avgProfit)}, profitable in ${d.done.filter((m) => m.profit > 0).length} of ${d.done.length}.`, { size: 8.5, c: MUTED });

  heading('Cash flow');
  legend([['Cash balance', C.blue], ['Money in', C.green], ['Money out', C.red]]);
  barChart([
    { label: 'Opening cash', values: [cf.opening], colors: [C.blue] }, { label: 'Money in', values: [cf.inflow], colors: [C.green] },
    { label: 'Money out', values: [cf.outflow], colors: [C.red] }, { label: 'Closing cash', values: [cf.closing], colors: [C.blue] },
  ], 46);

  if (d.spend.length) {
    heading('Biggest expenses', 40);
    const max = Math.max(1, ...d.spend.map((x) => x.amount));
    d.spend.forEach((x) => {
      room(10); font('normal', 9); color(INK); doc.text(x.name, M, y); font('bold', 9); doc.text(ugx(x.amount), W - M, y, { align: 'right' });
      doc.setFillColor(243, 244, 246); doc.roundedRect(M, y + 1.5, W - 2 * M, 1.8, 0.9, 0.9, 'F');
      doc.setFillColor(...C.amber); doc.roundedRect(M, y + 1.5, Math.max(((W - 2 * M) * x.amount) / max, 1.8), 1.8, 0.9, 0.9, 'F'); y += 8;
    });
  }

  // ── Statements
  heading('Profit and loss', 50);
  sHead('Income'); sRow('Sales (excl. VAT)', pl.sales, { indent: true }); sRow('Less: sales returns', -pl.returns, { indent: true }); sRow('Net sales', pl.netSales, { bold: true });
  sHead('Cost of goods sold'); sRow('Cost of goods sold', pl.cogs, { indent: true }); sRow('Gross profit', pl.grossProfit, { bold: true, note: `${pl.grossMargin.toFixed(1)}%` });
  sHead('Operating expenses'); pl.opex.forEach((o) => sRow(o.name, o.amount, { indent: true })); sRow('Total operating expenses', pl.opexTotal, { bold: true });
  sHead('Other'); sRow('Write-offs & damaged returns', pl.shrinkage, { indent: true }); sRow('Till over/short', pl.cashShort, { indent: true }); sRow('Loan interest', pl.interest, { indent: true });
  sRow(pl.net >= 0 ? 'Net profit' : 'Net loss', pl.net, { bold: true, note: `${pl.netMargin.toFixed(1)}%` });

  heading('Balance sheet', 50);
  sHead('Assets'); bs.assets.forEach((r) => sRow(r.code === '1100' ? 'Receivables (owed by customers)' : `${r.code} ${r.name}`, r.amount, { indent: true })); sRow('Total assets', bs.totalAssets, { bold: true });
  sHead('Liabilities'); bs.liabilities.forEach((r) => sRow(`${r.code} ${r.name}`, r.amount, { indent: true })); sRow('Total liabilities', bs.totalLiabilities, { bold: true });
  sHead('Equity'); bs.equity.forEach((r) => sRow(r.name, r.amount, { indent: true })); sRow('Total equity', bs.totalEquity, { bold: true });
  sRow('Liabilities + equity', bs.totalLiabilities + bs.totalEquity, { bold: true, note: bs.balanced ? 'balanced' : 'OUT OF BALANCE' });

  heading('Cash flow statement', 40);
  sRow('Opening cash & mobile money', cf.opening, { bold: true }); cf.rows.forEach((r) => sRow(r.label, r.amount, { indent: true }));
  sRow('Net movement', cf.inflow + cf.outflow, { bold: true }); sRow('Closing cash & mobile money', cf.closing, { bold: true });

  // ── Loans
  heading('Loans and repayment capacity', 50);
  if (d.loans.length) {
    const cols = [M, M + 42, W - M - 58, W - M - 30, W - M]; // lender, terms, borrowed(r), owing(r), instalment(r)
    font('bold', 7.5); color(MUTED); doc.text('Lender', cols[0], y); doc.text('Terms', cols[1], y);
    doc.text('Borrowed', cols[2] + 24, y, { align: 'right' }); doc.text('Owing', cols[3] + 22, y, { align: 'right' }); doc.text('Instalment', cols[4], y, { align: 'right' }); y += 4;
    d.loans.forEach((l) => {
      const terms = doc.splitTextToSize(chipText(l), cols[2] - cols[1] - 2), rowH = Math.max(5.5, terms.length * 3.6 + 2); room(rowH);
      font('normal', 8.5); color(INK); doc.text(`${l.lender}${l.status === 'paid' ? ' (paid off)' : ''}`.slice(0, 24), cols[0], y);
      font('normal', 7.5); doc.text(terms, cols[1], y);
      font('normal', 8.5); doc.text(num(l.principal), cols[2] + 24, y, { align: 'right' }); doc.text(num(l.balance), cols[3] + 22, y, { align: 'right' });
      doc.text(l.status === 'paid' ? '' : `${num(l.installment)} / ${freqWord(l)}`, cols[4], y, { align: 'right' }); y += rowH;
    }); y += 2;
  }
  bullet(`Debt to equity: ${stats.de}`);
  if (d.done.length) bullet(`Average profit before loan interest: ${ugx(stats.avgBefore)} a month`);
  if (stats.debtMonthly > 0) bullet(`Monthly loan payments${d.proposed > 0 ? ' including the new loan' : ''}: ${ugx(stats.debtMonthly)}${stats.mixedFreq ? ' (weekly payments converted to a monthly figure)' : ''}`);
  if (stats.cover !== null) bullet(`Repayment cover: ${stats.cover.toFixed(2)} times (profit before interest divided by monthly payments; lenders often look for 1.25 or more)`);
  if (stats.surplus !== null && stats.debtMonthly > 0) bullet(`Left over each month after loan payments: ${ugx(stats.surplus)}`);
  if (!d.done.length) para('Not enough completed months of sales to work out averages yet.', { size: 8.5, c: MUTED });

  // ── Basis of preparation and signature
  room(46); y += 4;
  font('bold', 9); color(INK); doc.text('Basis of preparation', M, y); y += 4.5;
  para('Prepared from the business’s own sales, stock and ledger records. These statements have not been audited. Sales are recorded when made, including sales on credit; money customers still owe appears as receivables. Prices include VAT; revenue is shown without VAT.', { size: 8.5, c: MUTED, gap: 10 });
  room(18); doc.setDrawColor(...MUTED); doc.setLineWidth(0.3);
  doc.line(M, y + 8, M + 78, y + 8); doc.line(W - M - 60, y + 8, W - M, y + 8);
  font('normal', 8); color(MUTED); doc.text('Owner or director’s signature', M, y + 12.5); doc.text('Date', W - M - 60, y + 12.5);

  // ── Footer on every page
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i += 1) {
    doc.setPage(i); doc.setDrawColor(...LINE); doc.setLineWidth(0.3); doc.line(M, H - 16, W - M, H - 16);
    font('bold', 8); color(BRAND); doc.text('Powered by RadiExpense', M, H - 11);
    font('normal', 7.5); color(MUTED); doc.text('Unaudited statements prepared from the business’s own records.', M, H - 7.5);
    doc.text(`Page ${i} of ${pages}`, W - M, H - 11, { align: 'right' });
  }
  return doc;
}

export async function exportFinancialStatements(d, filename) {
  const doc = await buildStatementsPdf(d);
  const safe = String(d.businessName || 'business').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '');
  doc.save(filename || `${safe}-financial-statements.pdf`);
  return doc;
}