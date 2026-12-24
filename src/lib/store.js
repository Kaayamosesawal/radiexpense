// Inventory, POS and books: written straight to Firestore. firestore.rules decides who may write what.
import { collection, doc, getCountFromServer, getDocs, query, runTransaction, serverTimestamp, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { commit, isOffline, readDoc, readQuery } from './offline.js';
import { can, mapHeaders, normaliseTax } from '../../shared/tiers.js';
import { hasFeature } from '../../shared/plans.js';
import * as L from '../../shared/ledger.js';
import { efrisJob } from '../../shared/efrisJob.js';
import { toIsoDate } from './inventoryAnalytics.js';
import { STAFF_DISCOUNT_LIMIT_PCT, cleanTiers, cleanUnits, parseTiersText, parseUnitsText, priceFor, sellUnits } from './pricing.js';

const err = (status, message) => Object.assign(new Error(message), { status });
const need = (biz, perm) => { if (!can(biz.role, perm)) throw err(403, `Your role (${biz.role}) cannot ${perm}`); };
const sid = (b, p) => `${b}_${p}`;
const needNet = (what) => { if (isOffline()) throw err(503, `${what} needs an internet connection.`); };
const ref = (name, id) => (id ? doc(db, name, id) : doc(collection(db, name)));
const efrisOn = (biz) => hasFeature(biz, 'efris') && !!biz.owner?.efris?.enabled;

// Quantities can be fractional: trim float drift (1 - 0.9 = 0.09999999999999998).
const r3 = (n) => Math.round(n * 1000) / 1000;

// FEFO deduction from a stock doc. Returns { cost, next }
function deduct(stock, qty) {
  const batches = (stock.batches || []).map((b) => ({ ...b })).sort((a, b) => ((a.expiry || '9999') < (b.expiry || '9999') ? -1 : 1));
  let left = qty;
  for (const b of batches) { const t = Math.min(b.qty, left); b.qty = r3(b.qty - t); left = r3(left - t); }
  return { cost: L.r0(qty * (stock.avgCost || 0)), next: { ...stock, qty: r3(stock.qty - qty), batches: batches.filter((b) => b.qty > 0) } };
}

/** Add or edit one item. Free plan: the counter doc is what lets the rules enforce the item limit. */
export async function saveProduct(biz, b) {
  need(biz, 'manage_inventory');
  const uid = biz.ownerUid;
  const name = String(b.name || '').trim(), price = Number(b.price), cost = Number(b.cost || 0), qty = b.isService ? 0 : Number(b.openingQty || 0);
  const isService = !!b.isService, minutes = Math.max(0, Math.round(Number(b.minutes) || 0));
  if (name.length < 2) throw err(400, 'Item name is required');
  if (!(price >= 0)) throw err(400, 'Enter a valid selling price');
  if (!(cost >= 0) || !(qty >= 0)) throw err(400, 'Cost and quantity cannot be negative');
  const taxCategory = ['standard', 'zero', 'exempt'].includes(b.taxCategory) ? b.taxCategory : 'standard';
  const custom = Object.fromEntries(Object.entries(b.custom || {}).slice(0, 20).map(([k, v]) => [String(k).slice(0, 40), String(v).slice(0, 200)]));
  const data = { uid, name, sku: String(b.sku || '').trim(), barcode: String(b.barcode || '').trim(), category: String(b.category || '').trim(),
    unit: String(b.unit || 'pc').trim(), price, cost, taxCategory, reorderLevel: isService ? 0 : Number(b.reorderLevel || 0), custom, ...(b.isService !== undefined && { isService, minutes: isService ? minutes : 0 }), updatedAt: Date.now() };

  // Boxes / sacks / packets and wholesale prices. Left alone when the form doesn't send them, so saving from an older form can't wipe them.
  if (b.units !== undefined) data.units = cleanUnits(b.units);
  if (b.tiers !== undefined) data.tiers = cleanTiers(b.tiers);
  // Kit or recipe: selling one takes these parts out of stock
  if (b.components !== undefined) data.components = b.components.map((c) => ({ productId: String(c.productId), qty: Number(c.qty) })).filter((c) => c.productId && c.productId !== b.id && c.qty > 0).slice(0, 20);
  if (data.units?.some((u) => u.name.toLowerCase() === data.unit.toLowerCase())) throw err(400, `A selling unit can't be called "${data.unit}": that is already the unit stock is counted in`);

  if (b.id) { await commit(updateDoc(ref('products', b.id), data), name); return { id: b.id, created: false }; }

  const product = ref('products'), branchId = b.branchId || biz.branchId || 'main';
  const batch = writeBatch(db);
  if (!biz.isPro) {
    const counter = ref('counters', uid), snap = await readDoc(counter).catch(() => null);
    const items = query(collection(db, 'products'), where('uid', '==', uid));
    const n = snap?.exists() ? snap.data().products
      : isOffline() ? (await readQuery(items)).size : (await getCountFromServer(items)).data().count;
    if (n >= biz.limits.products) throw err(402, `Free plan is limited to ${biz.limits.products} items. Upgrade on your Profile page.`);
    batch.set(counter, { products: n + 1, lastProductId: product.id });
  }
  batch.set(product, { ...data, createdAt: Date.now() });
  if (qty > 0) {
    const value = L.r0(qty * cost);
    batch.set(ref('stock', sid(branchId, product.id)), { uid, branchId, productId: product.id, qty, avgCost: cost, batches: b.expiry || b.batch ? [{ batch: String(b.batch || '').trim(), expiry: toIsoDate(b.expiry), qty }] : [], updatedAt: Date.now() });
    batch.set(ref('stockMovements', `open_${product.id}`), { uid, branchId, productId: product.id, type: 'RECEIPT', qty, value, refId: 'opening', createdAt: Date.now() });
    if (value > 0) {
      const je = L.openingBalanceEntry({ uid, branchId, importId: `open_${product.id}`, total: value, actor: { uid: biz.uid } });
      batch.set(ref('journalEntries', je.id), { ...je, createdAt: Date.now() });
    }
  }
  await commit(batch.commit(), name);
  return { id: product.id, created: true };
}

/** Excel import (Pro). Upsert key: SKU → barcode → name. */
export async function importProducts(biz, { rows, mapping, branchId = biz.branchId || 'main', defaultTax = 'standard' }) {
  need(biz, 'manage_inventory');
  if (!biz.isPro) throw err(402, 'Excel import is a Pro feature');
  needNet('Excel import');   // it adds to current stock, which must be up to date
  if (!rows?.length) throw err(400, 'No rows to import');
  if (rows.length > 5000) throw err(400, 'Import at most 5,000 rows at a time');
  const uid = biz.ownerUid, map = mapping || mapHeaders(Object.keys(rows[0]));   // `mapping` = the user's own column choices
  const errors = [], good = [];
  rows.forEach((raw, i) => {
    const r = { custom: {} };
    for (const [h, key] of Object.entries(map)) {
      const v = raw[h]; if (key === 'ignore' || v === '' || v == null) continue;
      if (key.startsWith('custom:')) r.custom[key.slice(7)] = v; else r[key] = v;
    }
    ['price', 'cost', 'qty', 'reorderLevel'].forEach((k) => { if (r[k] != null) r[k] = Number(String(r[k]).replace(/[, ]/g, '')); });
    if (!r.name) return errors.push({ row: i + 2, error: 'Missing name' });
    // "box=24@48000; sack=50" and "12=1800; 100=1700". Cells we can't read are dropped (the import screen warns about them).
    if (r.units != null) { r.units = cleanUnits(parseUnitsText(r.units)); if (!r.units.length) delete r.units; }
    if (r.tiers != null) { r.tiers = cleanTiers(parseTiersText(r.tiers)); if (!r.tiers.length) delete r.tiers; }
    r.name = String(r.name).trim();
    if (!(r.price >= 0)) return errors.push({ row: i + 2, error: 'Missing or invalid price' });
    r.taxCategory = normaliseTax(r.taxCategory, defaultTax);
    if (r.kind != null) {
      r.isService = String(r.kind).trim().toLowerCase().startsWith('serv'); delete r.kind;
      if (r.isService) { delete r.qty; delete r.batch; delete r.expiry; r.reorderLevel = 0; }
    }
    good.push(r);
  });

  const existing = await getDocs(query(collection(db, 'products'), where('uid', '==', uid)));
  const idx = new Map();
  existing.docs.forEach((d) => { const p = d.data(); [p.sku, p.barcode, p.name].filter(Boolean).forEach((k) => idx.set(String(k).toLowerCase(), d.id)); });
  const known = new Set(existing.docs.map((d) => d.id));
  // Current stock for this branch: an import ADDS to what is on hand, so stock matches the movement and journal written below.
  const stockSnap = await getDocs(query(collection(db, 'stock'), where('uid', '==', uid), where('branchId', '==', branchId)));
  const stockBy = new Map(stockSnap.docs.map((d) => [d.data().productId, d.data()]));
  let created = 0, updated = 0;
  for (let i = 0; i < good.length; i += 100) {
    const batch = writeBatch(db); let openingValue = 0;
    for (const r of good.slice(i, i + 100)) {
      const key = String(r.sku || r.barcode || r.name).toLowerCase();
      const id = idx.get(key) || ref('products').id;
      idx.set(key, id);
      const isNew = !known.has(id); known.add(id); isNew ? created++ : updated++;
      const { qty, batch: bn, expiry, ...prod } = r;
      batch.set(ref('products', id), { ...prod, uid, updatedAt: Date.now(), ...(isNew && { createdAt: Date.now() }) }, { merge: true });
      if (qty > 0) {
        const unitCost = r.cost || 0, cur = stockBy.get(id) || { qty: 0, avgCost: 0, batches: [] };
        const newQty = r3(cur.qty + qty);
        const avgCost = newQty > 0 ? (Math.max(cur.qty, 0) * (cur.avgCost || 0) + qty * unitCost) / (Math.max(cur.qty, 0) + qty) : unitCost;   // weighted average, like a restock
        const batches = bn || expiry ? [...(cur.batches || []), { batch: bn || '', expiry: toIsoDate(expiry), qty }] : cur.batches || [];
        stockBy.set(id, { ...cur, qty: newQty, avgCost, batches });
        openingValue += L.r0(qty * unitCost);
        batch.set(ref('stock', sid(branchId, id)), { uid, branchId, productId: id, qty: newQty, avgCost, batches, updatedAt: Date.now() }, { merge: true });
        batch.set(ref('stockMovements'), { uid, branchId, productId: id, type: 'RECEIPT', qty, value: L.r0(qty * (r.cost || 0)), refId: 'excel-import', by: biz.uid, createdAt: Date.now() });
      }
    }
    if (openingValue > 0) {   // journalled in the same batch, so books and stock can't drift apart
      const je = L.openingBalanceEntry({ uid, branchId, importId: ref('journalEntries').id, total: openingValue, actor: { uid: biz.uid } });
      batch.set(ref('journalEntries', je.id), { ...je, createdAt: Date.now() });
    }
    await batch.commit();
  }
  return { created, updated, skipped: errors.length, errors: errors.slice(0, 50) };
}

/**
 * saleId is the idempotency key, so the offline queue can safely retry.
 * `tenders` is money actually received. A part-paid or unpaid sale is a CREDIT sale: it needs `credit: true`, a `customer`
 * and a `dueDate`, and the unpaid rest is booked to receivables here (the client never sends a 'credit' tender).
 */
export async function recordSale(biz, { bookingId = null, saleId, branchId = biz.branchId || 'main', lines, tenders, soldAt, credit = false, customer = null, dueDate = null, discountReason = '', cashierName = biz.userName || '' }) {
  need(biz, 'sell');
  if (!saleId || !lines?.length || !tenders) throw err(400, 'saleId, lines and tenders are required');
  if (tenders.some((t) => t.method === 'credit' || !(t.amount >= 0))) throw err(400, 'Invalid payment');
  const uid = biz.ownerUid;
  return runTransaction(db, async (tx) => {
    const saleRef = ref('sales', saleId);
    if ((await tx.get(saleRef)).exists()) return { duplicate: true };
    const prodSnaps = await Promise.all(lines.map((l) => tx.get(ref('products', l.productId))));
    const prods = prodSnaps.map((s) => { if (!s.exists() || s.data().uid !== uid) throw err(404, 'Unknown product'); return { id: s.id, ...s.data() }; });

    const wanted = new Map();   // bundles/recipes explode into component deductions
    lines.forEach((l, i) => {
      // A service holds no stock of its own: only the supplies linked to it (if any) are used up.
      const comps = prods[i].components?.length ? prods[i].components : prods[i].isService ? [] : [{ productId: prods[i].id, qty: 1 }];
      comps.forEach((c) => wanted.set(c.productId, (wanted.get(c.productId) || 0) + c.qty * l.qty));
    });
    const ids = [...wanted.keys()];
    const stockSnaps = await Promise.all(ids.map((pid) => tx.get(ref('stock', sid(branchId, pid)))));

    let net = 0, vat = 0, total = 0, cogs = 0, subtotal = 0;
    const saleLines = lines.map((l, i) => {
      if (!(l.qty > 0)) throw err(400, 'Quantity must be positive');
      const p = prods[i];
      let unit = null, unitQty = null, factor = 1, unitPrice, list, discount = 0, overridden = false;
      if (l.unit) {
        // Sold by the box, sack, packet or piece. qty is in the BASE unit (stock is kept in that); unit + unitQty say what was sold.
        // The price is worked out here from the product (unit price, then any wholesale tier), never taken from the client.
        const u = sellUnits(p).find((x) => x.name.toLowerCase() === String(l.unit).toLowerCase());
        if (!u) throw err(400, `${p.name} is not sold by the ${l.unit}`);
        unitQty = Number(l.unitQty); factor = u.factor; unit = u.name;
        if (!(unitQty > 0) || (factor > 1 && !Number.isInteger(unitQty)) || Math.abs(r3(unitQty * factor) - l.qty) > 0.0005) throw err(400, `Quantity for ${p.name} does not match its unit`);
        unitPrice = priceFor(p, unit, unitQty).unitPrice;
        list = L.r0(unitPrice * unitQty);
        // Haggled discount (a line's own discount plus its share of any bill discount). Owners and managers (override_price) may give any amount.
        // Everyone else: up to STAFF_DISCOUNT_LIMIT_PCT off and never below cost.
        discount = L.r0(Number(l.discount) || 0);
        if (!(discount >= 0) || discount > list) throw err(400, `Invalid discount on ${p.name}`);
        if (discount > 0) {
          if (can(biz.role, 'override_price')) overridden = true;
          else if ((discount / list) * 100 > STAFF_DISCOUNT_LIMIT_PCT + 0.01 || list - discount < L.r0((p.cost || 0) * l.qty)) throw err(400, `This discount on ${p.name} needs the owner or a manager`);
        }
      } else {
        // Older queued sales: base unit only, optional price override.
        overridden = l.unitPrice != null && l.unitPrice !== p.price;
        if (overridden && !can(biz.role, 'override_price')) throw err(403, 'Price override not allowed for your role');
        unitPrice = overridden ? l.unitPrice : p.price;
        list = L.r0(unitPrice * l.qty);
      }
      const gross = list - discount, s = L.splitVat(gross, p.taxCategory);   // VAT is worked out on what the customer really pays
      net += s.net; vat += s.vat; total += gross; subtotal += list;
      return { productId: p.id, name: p.name, ...(p.isService && { isService: true }), qty: l.qty, ...(unit && { unit, unitQty, factor }), unitPrice, discount, gross, net: s.net, vat: s.vat, taxCategory: p.taxCategory || 'standard', overridden, ...(l.serial && { serial: String(l.serial).slice(0, 200) }) };
    });

    const writes = ids.map((pid, i) => {
      const q = r3(wanted.get(pid)), st = stockSnaps[i].exists() ? stockSnaps[i].data() : null;
      if (!st || st.qty < q) { if (!biz.owner.allowOversell) throw err(409, `Insufficient stock for ${prods.find((p) => p.id === pid)?.name || pid}`); }
      const { cost, next } = deduct(st || { qty: 0, avgCost: 0, batches: [] }, q);
      cogs += cost;
      return { pid, q, cost, next };
    });
    const paidNow = L.r0(tenders.reduce((s, t) => s + t.amount, 0)), owed = total - paidNow;
    if (paidNow > total) throw err(400, `Payments cannot be more than total ${total}`);
    if (owed > 0) {   // part-paid or unpaid: only allowed as a credit sale to a named customer
      if (!credit) throw err(400, `Payments must equal total ${total}`);
      if (!customer?.id || !String(customer.name || '').trim()) throw err(400, 'Choose a customer for a credit sale');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dueDate || ''))) throw err(400, 'Enter the date the customer will pay by');
    }

    // Dr cash/MoMo for what was paid, Dr receivables for the rest; Cr revenue + VAT as usual
    const je = L.saleEntry({ uid, branchId, saleId, tenders: owed > 0 ? [...tenders, { method: 'credit', amount: owed }] : tenders, net, vat, cogs, actor: { uid: biz.uid } });
    const now = Date.now();
    const discountTotal = subtotal - total;
    const sale = { uid, branchId, ...(bookingId && { bookingId }), cashierUid: biz.uid, cashierName, lines: saleLines, net, vat, total, cogs, tenders,
      ...(discountTotal > 0 && { subtotal, discount: discountTotal, discountReason: String(discountReason || '').slice(0, 60) }),
      journalId: je.id, fiscalStatus: efrisOn(biz) ? 'PENDING' : 'NOT_ENABLED', createdAt: now, soldAt: Math.min(Number(soldAt) || now, now),
      paid: paidNow, balance: owed, status: owed === 0 ? 'PAID' : paidNow > 0 ? 'PARTIAL' : 'UNPAID',
      ...(owed > 0 && { credit: true, dueDate, customer: { id: String(customer.id).slice(0, 100), name: String(customer.name).trim().slice(0, 80), phone: String(customer.phone || '').slice(0, 30) } }) };

    tx.set(saleRef, sale);
    tx.set(ref('journalEntries', je.id), { ...je, createdAt: Date.now() });
    writes.forEach((w, i) => {
      tx.set(ref('stock', sid(branchId, w.pid)), { ...w.next, uid, branchId, productId: w.pid, updatedAt: Date.now() }, { merge: true });
      tx.set(ref('stockMovements', `${saleId}_${i}`), { uid, branchId, productId: w.pid, type: 'SALE', qty: -w.q, value: w.cost, refId: saleId, createdAt: Date.now() });
    });
    saleLines.filter((l) => l.overridden).forEach((l, i) => tx.set(ref('auditLogs', `${saleId}_ovr${i}`),
      { uid, actor: biz.uid, action: l.discount > 0 ? 'DISCOUNT' : 'PRICE_OVERRIDE', productId: l.productId, price: l.unitPrice, ...(l.discount > 0 && { discount: l.discount, reason: String(discountReason || '').slice(0, 60) }), at: Date.now(), createdAt: Date.now() }));
    if (efrisOn(biz)) {
      // The tax authority needs qty x price = amount. Lines are in base units with the price after any discount, so send the effective price per base unit.
      const fiscal = { ...sale, lines: saleLines.map((l) => ({ ...l, unitPrice: l.discount > 0 || l.unit ? Math.round((l.gross / l.qty) * 10000) / 10000 : l.unitPrice })) };
      const j = efrisJob({ uid, type: 'INVOICE', refId: saleId, payload: { sale: fiscal } }); tx.set(ref('efrisQueue', j.id), j);
    }
    return { duplicate: false, sale: { id: saleId, ...sale } };
  });
}

/**
 * A customer pays all or part of a credit sale. paymentId is the idempotency key (the offline queue retries safely).
 * Dr cash/MoMo, Cr receivables. No EFRIS job: the invoice was reported when the sale was recorded.
 */
export async function recordPayment(biz, { paymentId, saleId, amount, method = 'cash', received, paidAt, cashierName = biz.userName || '' }) {
  need(biz, 'sell');
  amount = L.r0(Number(amount));
  if (!paymentId || !saleId) throw err(400, 'paymentId and saleId are required');
  if (!(amount > 0)) throw err(400, 'Enter an amount greater than zero');
  if (method === 'credit' || !L.TENDER_ACCOUNT[method]) throw err(400, 'Choose how the customer paid');
  const uid = biz.ownerUid;
  return runTransaction(db, async (tx) => {
    const payRef = ref('payments', paymentId), saleRef = ref('sales', saleId);
    const [pay, snap] = await Promise.all([tx.get(payRef), tx.get(saleRef)]);
    if (pay.exists()) return { duplicate: true };
    if (!snap.exists() || snap.data().uid !== uid) throw err(404, 'Sale not found');
    const s = snap.data(), owed = s.balance || 0;
    if (!s.credit || owed <= 0) throw err(400, 'Nothing is owed on this sale');
    if (amount > owed) throw err(400, `Only ${owed.toLocaleString()} is still owed on this sale`);
    const paid = L.r0((s.paid || 0) + amount), balance = L.r0(owed - amount), now = Date.now();
    const je = L.customerPaymentEntry({ uid, branchId: s.branchId, payId: paymentId, amount, method, actor: { uid: biz.uid } });
    tx.update(saleRef, { paid, balance, status: balance === 0 ? 'PAID' : 'PARTIAL', updatedAt: now });
    tx.set(payRef, { uid, branchId: s.branchId, saleId, customerId: s.customer?.id || null, amount, method, received: Number(received) || amount,
      paidAt: Math.min(Number(paidAt) || now, now), journalId: je.id, cashierUid: biz.uid, cashierName, createdAt: now });
    tx.set(ref('journalEntries', je.id), { ...je, createdAt: now });
    return { duplicate: false, balance };
  });
}

export async function requeueEfris(jobId) {
  await commit(updateDoc(ref('efrisQueue', jobId), { status: 'PENDING', attempts: 0, nextAttemptAt: Date.now(), lastError: null, requeuedAt: serverTimestamp() }), 'The EFRIS retry');
}

export async function saveEfrisSettings(biz, { tin, deviceNo, enabled }) {
  if (biz.role !== 'owner') throw err(403, 'Only the business owner can change EFRIS settings');
  if (!hasFeature(biz, 'efris')) throw err(402, 'EFRIS needs the Gold plan or higher. Upgrade on your Profile page.');   // firestore.rules only accepts efris changes on Pro
  if (!/^\d{10}$/.test(String(tin || ''))) throw err(400, 'TIN must be 10 digits');
  if (!deviceNo) throw err(400, 'Device number is required');
  await commit(updateDoc(ref('users', biz.ownerUid), { efris: { tin: String(tin), deviceNo: String(deviceNo), enabled: !!enabled } }), 'The EFRIS settings');
}

// ── EFRIS actions from the Books page ──
const needEfris = (biz) => { if (!efrisOn(biz)) throw err(402, 'Turn EFRIS on first (Gold or Platinum plan, then your Profile page).'); };

/** Save the URA commodity code on a product and queue its registration with EFRIS. */
export async function registerGoods(biz, product, code) {
  need(biz, 'manage_inventory'); needEfris(biz);
  const efrisCode = String(code || '').trim();
  if (!/^\d{6,18}$/.test(efrisCode)) throw err(400, 'Enter the commodity code from the EFRIS product list (digits only)');
  const j = efrisJob({ uid: biz.ownerUid, type: 'GOODS', refId: `${product.id}_${Date.now()}`,
    payload: { productId: product.id, name: product.name, unit: product.unit || 'pc', price: product.price, taxCategory: product.taxCategory || 'standard' } });
  const batch = writeBatch(db);
  batch.update(ref('products', product.id), { efrisCode, updatedAt: Date.now() });
  batch.set(ref('efrisQueue', j.id), j);
  await commit(batch.commit(), 'The goods registration');
}

/** Seller's debit note: an extra charge on one line of an earlier invoice, paid now. `noteId` is the idempotency key. */
export async function issueDebitNote(biz, { noteId, saleId, productId, amount, method = 'cash', reason }) {
  need(biz, 'refund'); needEfris(biz);
  amount = L.r0(Number(amount));
  if (!(amount > 0)) throw err(400, 'Enter an amount greater than zero');
  if (!String(reason || '').trim()) throw err(400, 'Give a reason for the extra charge');
  if (method === 'credit' || !L.TENDER_ACCOUNT[method]) throw err(400, 'Choose how the customer paid');
  needNet('A debit note');
  const uid = biz.ownerUid;
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref('sales', saleId));
    if (!snap.exists() || snap.data().uid !== uid) throw err(404, 'Sale not found');
    const s = snap.data(), sl = s.lines.find((x) => x.productId === productId);
    if (!sl) throw err(400, 'Choose an item on that invoice');
    if (s.fiscalStatus === 'NOT_ENABLED') throw err(400, 'That sale was never sent to EFRIS');
    const { net, vat } = L.splitVat(amount, sl.taxCategory);
    const je = L.debitNoteEntry({ uid, branchId: s.branchId, noteId, amount, net, vat, method, actor: { uid: biz.uid } });
    const j = efrisJob({ uid, type: 'DEBIT_NOTE', refId: noteId, payload: { saleId, method, reason: String(reason).trim().slice(0, 200), net, vat, amount,
      lines: [{ productId, name: sl.name, taxCategory: sl.taxCategory, gross: amount }] } });
    tx.set(ref('journalEntries', je.id), { ...je, createdAt: Date.now() });
    tx.set(ref('efrisQueue', j.id), j);
  });
}

/** Ask EFRIS whether a supplier's fiscal document number exists. The answer comes back on the queue job. */
export async function requestFdnCheck(biz, fdn) {
  need(biz, 'view_reports'); needEfris(biz);
  const clean = String(fdn || '').trim();
  if (!/^\d{12,20}$/.test(clean)) throw err(400, 'An FDN is 12 to 20 digits');
  const j = efrisJob({ uid: biz.ownerUid, type: 'FDN_CHECK', refId: `${clean}_${Date.now()}`, payload: { fdn: clean } });
  await commit(setDoc(ref('efrisQueue', j.id), j), 'The FDN check');
}

// ── Goods received (used by the Restock button), stock adjustments and returns ──
// Goods received: Dr Inventory / Cr the money account for what was paid now / Cr Accounts Payable for what is still owed.
// Paying the supplier later: Dr Accounts Payable / Cr the money account. Account codes come from shared/ledger.js.
const PAYER_ROLES = ['owner', 'manager', 'accountant'];   // same people the rules' canPaySuppliers allows
// The restock screens offer "Mobile money", which is not one of the POS tender names.
const paidFrom = (method) => (method === 'mobile' ? L.ACCOUNTS.MOMO_CLEARING : L.TENDER_ACCOUNT[method] || L.ACCOUNTS.CASH);

function purchaseEntry(base, total, paid, method) {
  const owed = L.r0(total - paid);
  const lines = [L.line(L.ACCOUNTS.INVENTORY, total, 0),
    ...(paid > 0 ? [L.line(paidFrom(method), 0, paid)] : []),
    ...(owed > 0 ? [L.line(L.ACCOUNTS.PAYABLE, 0, owed)] : [])];
  return { ...base, lines, ...L.assertBalanced(lines), ...(owed > 0 && { description: `${base.description} (on credit)` }) };
}

/**
 * Goods received. `paid` = amount paid now (default: all of it). Anything unpaid is booked as money owed to `supplier`
 * and tracked in `purchases` until settled with payPurchase().
 */
export async function receiveGoods(biz, { grnId, branchId = biz.branchId || 'main', lines, supplier = '', paid, method = 'cash', dueDate = null, efrisInvoiceNo = '', receivedAt }) {
  need(biz, 'receive');
  if (!grnId || !lines?.length) throw err(400, 'grnId and lines are required');
  if (lines.some((l) => !l.productId || !(Number(l.qty) > 0) || !(Number(l.unitCost) >= 0))) throw err(400, 'Each line needs a product, a quantity above zero and a cost of zero or more');
  const uid = biz.ownerUid, je = ref('journalEntries', `je_RECEIPT_${grnId}`);
  // When the goods were entered (kept while offline), unless the owner has since locked that period.
  const at = receivedAt > (biz.owner?.booksLockedTo || 0) ? receivedAt : Date.now();
  return runTransaction(db, async (tx) => {
    // Cashiers/storekeepers can't read journals, so the movement doc is the duplicate guard.
    if ((await tx.get(ref('stockMovements', `${grnId}_0`))).exists()) return { duplicate: true };
    const snaps = await Promise.all(lines.map((l) => tx.get(ref('stock', sid(branchId, l.productId)))));
    let total = 0;
    lines.forEach((l, i) => {
      const st = snaps[i].exists() ? snaps[i].data() : { qty: 0, avgCost: 0, batches: [] };
      // Received by the box? Cost it as boxes x cost per box, so the total is exactly what the supplier charged (unitCost per piece is rounded).
      const value = l.unitQty > 0 && l.unitCostPerUnit != null ? L.r0(l.unitQty * l.unitCostPerUnit) : L.r0(l.qty * l.unitCost); total += value;
      const qty = st.qty + l.qty;
      const avgCost = qty ? (st.qty * st.avgCost + value) / qty : l.unitCost;     // weighted average
      const batches = l.batch || l.expiry ? [...(st.batches || []), { batch: l.batch || '', expiry: l.expiry || null, qty: l.qty }] : st.batches || [];
      tx.set(ref('stock', sid(branchId, l.productId)), { uid, branchId, productId: l.productId, qty, avgCost, batches, updatedAt: Date.now() }, { merge: true });
      tx.set(ref('stockMovements', `${grnId}_${i}`), { uid, branchId, productId: l.productId, type: 'RECEIPT', qty: l.qty, value, refId: grnId, createdAt: at });
    });
    const paidNow = paid == null ? total : L.r0(Number(paid));
    if (!(paidNow >= 0) || paidNow > total) throw err(400, 'Amount paid must be between 0 and the total cost');
    const owed = L.r0(total - paidNow), who = String(supplier || '').trim().slice(0, 80);
    if (owed > 0 && !who) throw err(400, 'Enter the supplier you owe');
    if (total > 0) {   // nothing to journal for free stock (same as the opening-stock path)
      const base = L.receiptEntry({ uid, branchId, grnId, total, actor: { uid: biz.uid } });
      tx.set(je, { ...purchaseEntry(base, total, paidNow, method), createdAt: at });
      tx.set(ref('purchases', grnId), { uid, branchId, supplier: who, method, dueDate: dueDate || null, total, paid: paidNow, balance: owed,
        status: owed === 0 ? 'PAID' : paidNow > 0 ? 'PARTIAL' : 'UNPAID', efrisInvoiceNo: String(efrisInvoiceNo || '').trim().slice(0, 60),
        lines: lines.map((l) => ({ productId: l.productId, name: String(l.name || '').slice(0, 120), qty: l.qty, unitCost: l.unitCost, ...(l.unit && l.unitQty > 0 && { unit: String(l.unit).slice(0, 30), unitQty: Number(l.unitQty) }) })), createdAt: at });
    }
    if (efrisOn(biz)) { const j = efrisJob({ uid, type: 'STOCK_IN', refId: grnId, payload: { lines, branchId } }); tx.set(ref('efrisQueue', j.id), j); }
    return { duplicate: false, total, paid: paidNow, owed };
  });
}

/** Pay a supplier (all or part of a balance). payId is the idempotency key. Dr accounts payable, Cr cash. */
export async function payPurchase(biz, { payId, purchaseId, amount, method = 'cash' }) {
  if (!PAYER_ROLES.includes(biz.role)) throw err(403, `Your role (${biz.role}) cannot pay suppliers`);
  amount = L.r0(Number(amount));
  if (!payId || !purchaseId) throw err(400, 'payId and purchaseId are required');
  if (!(amount > 0)) throw err(400, 'Enter an amount greater than zero');
  const uid = biz.ownerUid;
  return runTransaction(db, async (tx) => {
    const payRef = ref('supplierPayments', payId), purRef = ref('purchases', purchaseId);
    const [pay, snap] = await Promise.all([tx.get(payRef), tx.get(purRef)]);
    if (pay.exists()) return { duplicate: true };
    if (!snap.exists() || snap.data().uid !== uid) throw err(404, 'Purchase not found');
    const p = snap.data();
    if (amount > p.balance) throw err(400, `Only ${p.balance.toLocaleString()} is still owed on this purchase`);
    const paid = L.r0(p.paid + amount), balance = L.r0(p.total - paid);
    const base = L.supplierPaymentEntry({ uid, branchId: p.branchId, payId, amount, actor: { uid: biz.uid } });
    const lines = [L.line(L.ACCOUNTS.PAYABLE, amount, 0), L.line(paidFrom(method), 0, amount)];
    const jid = `je_SUPPAY_${payId}`;
    tx.update(purRef, { paid, balance, status: balance === 0 ? 'PAID' : 'PARTIAL', updatedAt: Date.now() });
    tx.set(payRef, { uid, branchId: p.branchId, purchaseId, supplier: p.supplier, amount, method, createdAt: Date.now() });
    tx.set(ref('journalEntries', jid), { ...base, id: jid, description: `Paid supplier ${p.supplier || ''}`.trim(), lines, createdAt: Date.now() });
    return { duplicate: false, balance };
  });
}

export async function adjustStock(biz, { adjId, branchId = biz.branchId || 'main', productId, qtyDelta, reason, writeOff }) {
  need(biz, 'adjust'); if (writeOff) need(biz, 'writeoff');
  if (!adjId || !productId || !qtyDelta || !reason) throw err(400, 'adjId, productId, qtyDelta and reason are required');
  const uid = biz.ownerUid, type = writeOff ? 'WRITE_OFF' : 'ADJUSTMENT';
  return runTransaction(db, async (tx) => {
    const stockRef = ref('stock', sid(branchId, productId));
    if ((await tx.get(ref('stockMovements', adjId))).exists()) return { duplicate: true };
    const s = await tx.get(stockRef);
    const st = s.exists() ? s.data() : { qty: 0, avgCost: 0, batches: [] };
    const next = qtyDelta < 0 ? deduct(st, -qtyDelta).next : { ...st, qty: st.qty + qtyDelta };
    const value = L.r0(qtyDelta * st.avgCost);
    tx.set(stockRef, { ...next, uid, branchId, productId, updatedAt: Date.now() }, { merge: true });
    tx.set(ref('stockMovements', adjId), { uid, branchId, productId, type, qty: qtyDelta, value, reason, refId: adjId, createdAt: Date.now() });
    if (value) tx.set(ref('journalEntries', `je_${type}_${adjId}`), { ...L.adjustmentEntry({ uid, branchId, adjId, value, eventType: type, actor: { uid: biz.uid } }), createdAt: Date.now() });
    if (efrisOn(biz)) { const j = efrisJob({ uid, type: 'STOCK_ADJUST', refId: adjId, payload: { productId, qtyDelta, reason, writeOff: !!writeOff, branchId } }); tx.set(ref('efrisQueue', j.id), j); }
    tx.set(ref('auditLogs', adjId), { uid, actor: biz.uid, action: type, productId, qtyDelta, reason, at: Date.now(), createdAt: Date.now() });
    return { duplicate: false, value };
  });
}

export async function returnSale(biz, { returnId, saleId, lines, restock = true, refundMethod = 'cash' }) {
  need(biz, 'refund');
  if (!returnId || !saleId || !lines?.length) throw err(400, 'returnId, saleId and lines are required');
  const uid = biz.ownerUid;
  // What has already been returned on this sale (a transaction can't run queries, so this is read first).
  // The rules already limit returns to people with Books access, who may list returns.
  const prior = await getDocs(query(collection(db, 'returns'), where('uid', '==', uid), where('saleId', '==', saleId)));
  const already = new Map();
  prior.docs.filter((d) => d.id !== returnId).forEach((d) => (d.data().lines || []).forEach((x) => already.set(x.productId, r3((already.get(x.productId) || 0) + x.qty))));
  const asked = new Map();
  lines.forEach((l) => asked.set(l.productId, r3((asked.get(l.productId) || 0) + Number(l.qty))));
  return runTransaction(db, async (tx) => {
    const retRef = ref('returns', returnId);
    const [r, sale] = await Promise.all([tx.get(retRef), tx.get(ref('sales', saleId))]);
    if (r.exists()) return { duplicate: true };
    if (!sale.exists() || sale.data().uid !== uid) throw err(404, 'Sale not found');
    const s = sale.data();
    if (s.writtenOff) throw err(400, 'This sale was written off as a bad debt, so it can’t be returned.');
    const snaps = await Promise.all(lines.map((l) => tx.get(ref('stock', sid(s.branchId, l.productId)))));
    let net = 0, vat = 0, cogs = 0;
    lines.forEach((l, i) => {
      const sl = s.lines.find((x) => x.productId === l.productId);
      if (!sl || !(l.qty > 0) || r3(asked.get(l.productId) + (already.get(l.productId) || 0)) > sl.qty) throw err(400, 'Return exceeds quantity sold');
      const sp = L.splitVat(L.r0((sl.gross * l.qty) / sl.qty), sl.taxCategory);   // l.qty is in base units; gross is after any discount
      net += sp.net; vat += sp.vat;
      const st = snaps[i].exists() ? snaps[i].data() : { qty: 0, avgCost: 0 };
      if (sl.isService) return;   // money back only: there is no stock to put back, and supplies used stay used
      const cost = L.r0(l.qty * (st.avgCost || 0)); cogs += cost;
      if (restock) tx.set(ref('stock', sid(s.branchId, l.productId)), { uid, branchId: s.branchId, productId: l.productId, qty: st.qty + l.qty, updatedAt: Date.now() }, { merge: true });
      tx.set(ref('stockMovements', `${returnId}_${i}`), { uid, branchId: s.branchId, productId: l.productId, type: 'RETURN', qty: restock ? l.qty : 0, value: cost, refId: returnId, quarantined: !restock, createdAt: Date.now() });
    });
    // Goods returned from an invoice that is still owing cancel what the customer owes first; only the rest is paid back.
    const creditPortion = s.credit ? Math.min(net + vat, s.balance || 0) : 0;
    const je = L.returnEntry({ uid, branchId: s.branchId, returnId, refundMethod, net, vat, cogs, restock, creditPortion, actor: { uid: biz.uid } });
    tx.set(retRef, { uid, saleId, lines, restock, refundMethod, net, vat, creditPortion, createdAt: Date.now() });
    if (creditPortion > 0) {
      const balance = L.r0(s.balance - creditPortion);
      tx.update(ref('sales', saleId), { balance, credited: L.r0((s.credited || 0) + creditPortion), status: balance === 0 ? 'PAID' : s.status, updatedAt: Date.now() });
    }
    tx.set(ref('journalEntries', je.id), { ...je, createdAt: Date.now() });
    if (efrisOn(biz) && s.fiscalStatus !== 'NOT_ENABLED') { const j = efrisJob({ uid, type: 'CREDIT_NOTE', refId: returnId, payload: { saleId, lines, net, vat } }); tx.set(ref('efrisQueue', j.id), j); }
    return { duplicate: false, refund: net + vat - creditPortion, creditPortion };   // refund = money handed back
  });
}
// ── Inter-branch transfers: requested → in_transit → received. Goods in transit are held on the transfer record.
const own = (biz, id) => { if (biz.role !== 'owner' && biz.branchId !== id) throw err(403, 'Only staff at that location can do this'); };
export async function requestTransfer(biz, { from, to, productId, name, qty }) {
  if (from === to || !productId || !(qty > 0)) throw err(400, 'Choose two locations, an item and a quantity');
  await commit(setDoc(ref('stockTransfers'), { uid: biz.ownerUid, from, to, productId, name, qty, receivedQty: 0, status: 'requested', requestedBy: biz.uid, createdAt: Date.now() }), 'The transfer request');
}
export async function dispatchTransfer(biz, id, opId = '') {
  need(biz, 'adjust');
  await runTransaction(db, async (tx) => {
    const tRef = ref('stockTransfers', id), t = (await tx.get(tRef)).data();
    if (opId && t?.dispatchOp === opId) return;   // this same tap already went through
    if (t?.status !== 'requested') throw err(409, 'Already dispatched');
    own(biz, t.from);
    const sRef = ref('stock', sid(t.from, t.productId)), st = (await tx.get(sRef)).data();
    if (!st || st.qty < t.qty) throw err(400, 'Not enough stock to send');
    const { next } = deduct(st, t.qty);
    let left = t.qty; const batches = [];
    [...(st.batches || [])].sort((a, b) => (a.expiry || '9999').localeCompare(b.expiry || '9999')).forEach((b) => { const q = Math.min(b.qty, left); if (q > 0) { batches.push({ ...b, qty: q }); left = r3(left - q); } });
    tx.set(sRef, { ...next, updatedAt: Date.now() });
    tx.set(ref('stockMovements', `${id}_out`), { uid: t.uid, branchId: t.from, productId: t.productId, type: 'TRANSFER_OUT', qty: -t.qty, value: L.r0(t.qty * (st.avgCost || 0)), refId: id, createdAt: Date.now() });
    tx.update(tRef, { status: 'in_transit', ...(opId && { dispatchOp: opId }), unitCost: st.avgCost || 0, batches, dispatchedBy: biz.uid, dispatchedAt: Date.now() });
  });
}
export async function receiveTransfer(biz, id, qty, opId = '') {
  need(biz, 'receive');
  await runTransaction(db, async (tx) => {
    const tRef = ref('stockTransfers', id), t = (await tx.get(tRef)).data();
    if (opId && t?.receiveOps?.includes(opId)) return;   // this same tap already went through
    if (t?.status !== 'in_transit') throw err(409, 'Nothing in transit');
    own(biz, t.to);
    const open = r3(t.qty - t.receivedQty);
    if (!(qty > 0 && qty <= open)) throw err(400, `Enter between 1 and ${open}`);
    const sRef = ref('stock', sid(t.to, t.productId)), st = (await tx.get(sRef)).data() || { qty: 0, avgCost: 0, batches: [] };
    let left = qty; const moved = [], rest = [];
    (t.batches || []).forEach((b) => { const q = Math.min(b.qty, left); left = r3(left - q); if (q > 0) moved.push({ ...b, qty: q }); if (b.qty > q) rest.push({ ...b, qty: r3(b.qty - q) }); });
    const total = r3(st.qty + qty), had = Math.max(st.qty, 0);
    tx.set(sRef, { uid: t.uid, branchId: t.to, productId: t.productId, qty: total, avgCost: (had * st.avgCost + qty * t.unitCost) / (had + qty), batches: [...(st.batches || []), ...moved], updatedAt: Date.now() }, { merge: true });
    const got = r3(t.receivedQty + qty);
    if (efrisOn(biz)) { const j = efrisJob({ uid: t.uid, type: 'STOCK_TRANSFER', refId: `${id}_${got}`, payload: { productId: t.productId, qty, from: t.from, to: t.to } }); tx.set(ref('efrisQueue', j.id), j); }
    tx.set(ref('stockMovements', `${id}_in_${got}`), { uid: t.uid, branchId: t.to, productId: t.productId, type: 'TRANSFER_IN', qty, value: L.r0(qty * t.unitCost), refId: id, createdAt: Date.now() });
    tx.update(tRef, { receivedQty: got, ...(opId && { receiveOps: [...(t.receiveOps || []), opId] }), batches: rest, status: got >= t.qty ? 'received' : 'in_transit', receivedBy: biz.uid, receivedAt: Date.now() });
  });
}
