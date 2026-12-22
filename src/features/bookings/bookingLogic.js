export const NEXT = { booked: ['waiting', 'Check in'], waiting: ['serving', 'Start'], serving: ['done', 'Finish'] };

const DAY = 864e5;
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const mins = (t) => {
  if (!t || !t.includes(':')) return 0;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
export const isOpen = (b) => !['done', 'cancelled'].includes(b.status);

/** Occupied interval in minutes since 1970. Stays run from midnight of arrival to midnight of departure, so a room is free again on departure day. */
const span = (b) => {
  const day = b.date ? Date.parse(`${b.date}T00:00:00Z`) / 60000 : 0;
  if (b.nights) return [day, day + b.nights * 1440];
  if (!b.time) return null;
  return [day + mins(b.time), day + mins(b.time) + (Number(b.minutes) || 60)];
};

export const clash = (list, b) => {
  const mine = b.resource && span(b);
  if (!mine) return undefined;
  return list.find((x) => {
    const theirs = x.id !== b.id && x.status !== 'cancelled' && (x.nights ? !x.checkedOut : isOpen(x)) && span(x);
    return theirs && String(x.resource || '').toLowerCase() === b.resource.toLowerCase() && mine[0] < theirs[1] && theirs[0] < mine[1];
  });
};

/** On this day: its own bookings, plus stays that started earlier and have not ended. */
export const onDate = (list, date) => list.filter((b) => b.date === date || (b.nights && b.date < date && date < addDays(b.date, b.nights)));

export const resourcesOf = (list) => [...new Map(list.filter((b) => b.resource).map((b) => [b.resource.toLowerCase(), b.resource])).values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
export const freeResources = (list, draft) => resourcesOf(list).filter((resource) => !clash(list, { ...draft, resource }));

export const queueOf = (list) =>
  list.filter((b) => b.status === 'waiting').sort((a, b) => (a.arrivedAt || 0) - (b.arrivedAt || 0));

export const overlay = (saved, pending) =>
  [...new Map([...saved, ...pending].map((b) => [b.id, b])).values()].sort(
    (a, b) => (a.time || '99').localeCompare(b.time || '99') || (a.createdAt || 0) - (b.createdAt || 0)
  );

export function folioSummary(booking) {
  const total = Math.max(0, Math.round(Number(booking?.total || 0)));
  const depositPaid = Math.max(0, Math.round(Number(booking?.depositPaid || 0)));
  const charges = Array.isArray(booking?.folioCharges)
    ? booking.folioCharges.reduce((s, c) => s + Math.round(Number(c.amount || 0)), 0)
    : 0;
  const gross = total + charges;
  const balance = Math.max(0, gross - depositPaid);
  return { total, charges, gross, depositPaid, balance };
}

/** What the POS needs to bill a booking: catalogue lines, plus any amount that has no catalogue item behind it. */
export function billLines(booking) {
  const qty = new Map(); let unbilled = 0;
  const add = (id, n) => qty.set(id, (qty.get(id) || 0) + n);
  if (booking.productId) add(booking.productId, booking.nights || 1); else unbilled += Math.round(Number(booking.total) || 0);
  (booking.folioCharges || []).forEach((c) => (c.productId ? add(c.productId, c.qty || 1) : (unbilled += Math.round(Number(c.amount) || 0))));
  return { lines: [...qty].map(([productId, n]) => ({ productId, qty: n })), unbilled };
}

/** Money already taken on this booking, by payment method. */
export function depositsByMethod(booking) {
  const list = booking.depositLedger?.length ? booking.depositLedger : booking.depositPaid > 0 ? [{ amount: booking.depositPaid, method: booking.depositMethod }] : [];
  const by = {};
  list.forEach((d) => { by[d.method || 'cash'] = (by[d.method || 'cash'] || 0) + (Number(d.amount) || 0); });
  return by;
}

/** Things a person at the desk should act on today. */
export function bookingAlerts(list, { today, nowMinutes, rebook = false }) {
  const late = list.filter((b) => b.status === 'booked' && b.date === today && !b.nights && b.time && nowMinutes - mins(b.time) > 15);
  const overstay = list.filter((b) => b.nights && !b.saleId && b.status !== 'cancelled' && b.status !== 'booked' && addDays(b.date, b.nights) <= today);
  const unbilled = list.filter((b) => b.status === 'done' && !b.saleId && folioSummary(b).gross > 0 && !(b.nights && addDays(b.date, b.nights) <= today));
  const due = [];
  if (rebook) {
    const byClient = new Map();
    list.filter((b) => b.status !== 'cancelled').forEach((b) => { const k = (b.phone || b.name).trim().toLowerCase(); byClient.set(k, [...(byClient.get(k) || []), b]); });
    for (const visits of byClient.values()) {
      const dates = [...new Set(visits.map((v) => v.date))].sort();
      const last = dates[dates.length - 1];
      if (dates.length < 2 || last >= today) continue;
      const usual = Math.round((Date.parse(last) - Date.parse(dates[0])) / DAY / (dates.length - 1));
      const since = Math.round((Date.parse(today) - Date.parse(last)) / DAY);
      // overdue, but not so long ago that they have clearly stopped coming
      if (since >= usual && since <= usual * 3) { const v = visits.find((x) => x.date === last); due.push({ name: v.name, phone: v.phone, since, usual }); }
    }
    due.sort((a, b) => b.since - a.since);
  }
  return { late, overstay, unbilled, due };
}

export function buildKitchenTickets(orders = [], branchId = 'main') {
  return orders
    .filter((o) => (o.branchId || 'main') === branchId && !['served', undefined].includes(o.kitchenStatus) && o.status !== 'cancelled' && (o.folioCharges?.length || o.lines?.length))
    .map((o) => ({
      id: o.id,
      tableOrRef: o.resource || o.table || o.id.slice(0, 6),
      station: o.station || 'hot_line',
      status: o.kitchenStatus || 'queued',
      items: (o.lines || o.folioCharges || []).map((l) => ({ name: l.name || l.label, qty: l.qty || 1, note: l.note || '' })),
      createdAt: o.createdAt || Date.now(),
    }));
}
