export const NEXT = { booked: ['waiting', 'Check in'], waiting: ['serving', 'Start'], serving: ['done', 'Finish'] };
export const BOOKING_MODES = ['general', 'hotel', 'restaurant', 'salon', 'clinic'];

const mins = (t) => {
  if (!t || !t.includes(':')) return 0;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
const open = (b) => !['done', 'cancelled'].includes(b.status);

export const clash = (list, b) =>
  b.resource && b.time
    ? list.find(
        (x) =>
          x.id !== b.id &&
          open(x) &&
          x.time &&
          x.resource.toLowerCase() === b.resource.toLowerCase() &&
          mins(b.time) < mins(x.time) + (Number(x.minutes) || 60) &&
          mins(x.time) < mins(b.time) + (Number(b.minutes) || 60)
      )
    : undefined;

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

export function buildKitchenTickets(orders = [], branchId = 'main') {
  return orders
    .filter((o) => (o.branchId || 'main') === branchId && o.kitchenStatus !== 'served')
    .map((o) => ({
      id: o.id,
      tableOrRef: o.resource || o.table || o.id.slice(0, 6),
      station: o.station || 'hot_line',
      status: o.kitchenStatus || 'queued',
      items: (o.lines || []).map((l) => ({ name: l.name, qty: l.qty, note: l.note || '' })),
      createdAt: o.createdAt || Date.now(),
    }));
}
