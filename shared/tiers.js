 // Shared by the React app (UI gating) and the Node server (real enforcement).
import { PLANS, planOf } from './plans.js';
import { MAX_TEAM, MODULES, has } from './teamAccess.js';

export const PAY_URL = 'https://slirus.com/pay';

// All three are paid ("Pro") plans. What each one opens is set in plans.js.
export const TIERS = {
  silver:   { label: 'Silver',   months: 1,  billingCycle: 'monthly'   },
  gold:     { label: 'Gold',     months: 3,  billingCycle: 'quarterly' },
  platinum: { label: 'Platinum', months: 12, billingCycle: 'yearly'    },
};

// Numbers are caps; booleans are paid features. Always check through limitsFor()/hasFeature(), never `plan === 'pro'` directly.
export const FREE_LIMITS = { products: 100, branches: 1, staff: 0, excelImport: false, efris: false, ledgerReports: false, inventoryAnalytics: false, expiryTracking: false, customColumns: false };
export const PRO_LIMITS  = { products: Infinity, branches: Infinity, staff: MAX_TEAM, excelImport: true, efris: true, ledgerReports: true, inventoryAnalytics: true, expiryTracking: true, customColumns: true };

export const GRACE_DAYS = 3; // matches the server's expiry sweep

export function isProActive(userDoc, now = Date.now()) {
  if (!userDoc || userDoc.plan !== 'pro' || userDoc.planStatus !== 'active') return false;
  const exp = userDoc.planExpiresAt?.toMillis ? userDoc.planExpiresAt.toMillis()
            : userDoc.planExpiresAt?.toDate ? userDoc.planExpiresAt.toDate().getTime()
            : userDoc.planExpiresAt ? new Date(userDoc.planExpiresAt).getTime() : 0;
  return exp + GRACE_DAYS * 864e5 > now;
}
export function limitsFor(userDoc) {
  const plan = planOf({ isPro: isProActive(userDoc), owner: userDoc });
  if (plan === 'free') return FREE_LIMITS;
  const { staff, branches, features } = PLANS[plan];
  return { ...PRO_LIMITS, staff, branches, efris: features.includes('efris') };
}
export const hasFeature = (userDoc, feature) => !!limitsFor(userDoc)[feature];

/** For "Pro ends in 3 days" banners: { active, inGrace, expiresAt (ms), daysLeft (negative once expired) }. */
export function planInfo(userDoc, now = Date.now()) {
  const raw = userDoc?.planExpiresAt;
  const expiresAt = raw?.toMillis ? raw.toMillis() : raw?.toDate ? raw.toDate().getTime() : raw ? new Date(raw).getTime() : 0;
  const active = isProActive(userDoc, now);
  return { active, inGrace: active && expiresAt > 0 && expiresAt < now, expiresAt, daysLeft: expiresAt ? Math.ceil((expiresAt - now) / 864e5) : null, tier: userDoc?.tier || null };
}

export const payLink = ({ uid, tier, email }) =>
  `${PAY_URL}?app=radiexpense&tier=${tier}&uid=${encodeURIComponent(uid)}${email ? `&email=${encodeURIComponent(email)}` : ''}`;

// ── Roles & access ──────────────────────────────────────────────────────────
// Two kinds of team access exist, and both are understood:
//   • access areas  (teamAccess.js MODULES): a member holds one or more of 'pos' | 'inventory' | 'books'
//   • named roles   (older staff records):   'manager' | 'accountant' | 'storekeeper' | 'cashier'
export const ROLE_PERMISSIONS = {
  owner:       ['*'],
  manager:     ['sell', 'refund', 'override_price', 'receive', 'adjust', 'writeoff', 'manage_inventory', 'view_reports', 'close_shift', 'expenses'],
  accountant:  ['view_reports', 'expenses', 'approve_bills', 'lock_period'],
  storekeeper: ['receive', 'adjust', 'manage_inventory'],
  cashier:     ['sell', 'close_shift'],
};
export const MODULE_PERMISSIONS = {
  pos:       ['sell', 'close_shift'],
  inventory: ['receive', 'adjust', 'manage_inventory'],
  books:     ['view_reports', 'expenses', 'approve_bills', 'lock_period'],
};

/** The role a signed-in person acts under, from their staffLinks document (null = the owner themself).
 *  Never promotes a team member: a link with no valid role or area gets NO access. */
export function roleOfLink(link) {
  if (!link) return 'owner';
  const areas = Array.isArray(link.roles) ? [...new Set(link.roles.map((r) => String(r).toLowerCase()).filter((r) => has(MODULES, r)))] : [];
  if (areas.length) return areas;
  const named = String(link.role || '').toLowerCase();
  return named !== 'owner' && has(ROLE_PERMISSIONS, named) ? named : [];
}

const permCache = new Map();
export function permissionsOf(role) {
  const key = Array.isArray(role) ? role.join(',') : String(role || '');
  let set = permCache.get(key); if (set) return set;
  set = new Set();
  for (const r of key.split(',')) {
    const k = r.trim().toLowerCase();
    if (k === 'owner') { set = new Set(['*']); break; }
    (ROLE_PERMISSIONS[k] || MODULE_PERMISSIONS[k] || []).forEach((p) => set.add(p));
  }
  permCache.set(key, set); return set;
}
export const can = (role, perm) => { const p = permissionsOf(role); return p.has('*') || p.has(perm); };
export const isOwnerRole = (role) => role === 'owner';
export const roleLabel = (role) => (Array.isArray(role) ? role.map((r) => MODULES[r]?.label || r).join(' + ') : String(role || ''));

// ── Sectors and business-type presets ───────────────────────────────────────
// Every account is either a physical goods dealer or a service provider. The sector is DERIVED from businessType (the main
// type). `businessTypes` holds everything the business ticked.
export const SECTORS = {
  goods:   { label: 'Physical goods dealer', hint: 'Shops, pharmacies, electronics, hardware, fashion, agro-vet' },
  service: { label: 'Service provider',      hint: 'Salons, garages, hotels, food, delivery, IT solutions, clinics, schools' },
};

const PHARMA = { trackBatch: true, defaultTax: 'exempt', regulated: true, fields: ['genericName', 'strength', 'dosageForm', 'prescriptionOnly'] };
const LODGING = { trackBatch: false, defaultTax: 'standard', fields: ['roomType', 'capacity'],
  booking: { mode: 'hotel', title: 'Rooms & Stays', resource: 'Room', nights: true, needsService: true, service: 'Room / rate', charge: 'Add to room bill' } };
const DINING = { trackBatch: false, defaultTax: 'standard', recipes: true,
  booking: { mode: 'restaurant', title: 'Tables & Orders', resource: 'Table', kitchen: true, service: 'Package (optional)', charge: 'Add to order' } };

const booking = (mode, title, resource, extra = {}) => ({ mode, title, resource, service: 'Service', charge: 'Add service or product', ...extra });
const SALON = booking('salon', 'Appointments', 'Stylist / chair', { needsService: true, rebook: true });
const JOBS = booking('job', 'Job Cards', 'Technician / bay', { needsService: true, service: 'Service / labour', charge: 'Add part or labour' });
const GENERAL = booking('general', 'Bookings & Orders', 'Staff / counter', { service: 'Service (optional)' });

// A category is only a heading on the forms; a business ticks one or more types under one or more categories.
export const CATEGORIES = {
  care:      { sector: 'service', label: 'Personal care & wellness' },
  auto:      { sector: 'service', label: 'Automotive & repair' },
  stay:      { sector: 'service', label: 'Hospitality, travel & recreation' },
  food:      { sector: 'service', label: 'Food & beverage service' },
  logistics: { sector: 'service', label: 'Logistics, delivery & mobility' },
  agency:    { sector: 'service', label: 'Document, utility & agency services' },
  social:    { sector: 'service', label: 'Healthcare, education & non-profits' },
  everyday:  { sector: 'goods', label: 'Everyday retail & FMCG' },
  health:    { sector: 'goods', label: 'Pharmacy, health & beauty' },
  electronics: { sector: 'goods', label: 'Electronics, phones & accessories' },
  hardware:  { sector: 'goods', label: 'Hardware, construction & auto parts' },
  fashion:   { sector: 'goods', label: 'Fashion, footwear & home goods' },
  agro:      { sector: 'goods', label: 'Agro-vet & farm supplies' },
  specialty: { sector: 'goods', label: 'Fuel, gas & specialty retail' },
};

const types = (category, base, list) => Object.fromEntries(Object.entries(list).map(([key, v]) => {
  const { label, ...extra } = typeof v === 'string' ? { label: v } : v;
  return [key, { label, category, sector: CATEGORIES[category].sector, trackBatch: false, defaultTax: 'standard', fields: [], ...base, ...extra }];
}));
const SERIAL = { serials: true, fields: ['brand', 'model', 'warranty'] };

// Existing keys (retail, salon, clinic …) are unchanged so saved accounts keep working.
export const BUSINESS_TYPES = {
  ...types('everyday', { fields: ['brand'] }, {
    retail: { label: 'Retail / provisions shop', fields: ['brand', 'size', 'color'] },
    wholesale: { label: 'Wholesale shop', uom: true, wholesale: true },
    supermarket: { label: 'Supermarket', trackBatch: true, fields: ['brand', 'aisle', 'weighed'] },
    minimart: { label: 'Mini-mart / convenience store', trackBatch: true },
    kiosk: 'Kiosk', butchery: { label: 'Butchery', fields: ['weighed'] }, produce: { label: 'Produce stall', fields: ['weighed'] },
  }),
  ...types('health', {}, {
    pharmacy: { label: 'Pharmacy', ...PHARMA }, drugshop: { label: 'Drug shop', ...PHARMA },
    cosmetics: { label: 'Cosmetics store', trackBatch: true, fields: ['brand', 'shade'] },
    babycare: { label: 'Baby-care shop', trackBatch: true, fields: ['brand', 'size'] },
  }),
  ...types('electronics', SERIAL, { phones: 'Phone shop', computers: 'Computer dealer', solar: 'Solar / inverter vendor', appliances: 'Appliance store' }),
  ...types('hardware', { uom: true, wholesale: true, fields: ['brand', 'size'] }, {
    hardware: 'Hardware store', electricals: 'Plumbing / electrical supplier', paint: { label: 'Paint shop', fields: ['brand', 'color'] },
    spareparts: { label: 'Spare-parts dealer', fields: ['brand', 'partNumber', 'vehicleModel'] },
  }),
  ...types('fashion', { fields: ['brand', 'size', 'color'] }, {
    clothing: 'Clothing boutique', shoes: 'Shoe store', fabric: 'Fabric / textile shop', furniture: 'Furniture / home-decor showroom',
  }),
  ...types('agro', { trackBatch: true, fields: ['brand'] }, { agroinput: 'Agro-input shop', animalfeed: 'Animal-feed dealer', seeds: 'Seed / fertilizer distributor' }),
  ...types('specialty', { fields: ['brand'] }, { lpg: 'LPG / gas depot', liquor: 'Liquor / wine shop', bookstore: 'Bookstore', stationery: 'Stationery store', giftshop: 'Gift shop' }),

  ...types('care', { booking: SALON, fields: ['menuCategory'] }, {
    salon: 'Hair & beauty salon', barbershop: 'Barbershop', nails: 'Nail parlour', spa: 'Spa', fitness: 'Fitness centre / gym',
  }),
  ...types('auto', { booking: JOBS, fields: ['menuCategory'] }, {
    garage: 'Auto garage', carwash: 'Car wash', repairshop: { label: 'Phone / laptop / electronics repair', serials: true },
  }),
  ...types('stay', { booking: GENERAL, fields: ['menuCategory'] }, {
    hotel: { label: 'Hotel', ...LODGING }, lodge: { label: 'Lodge', ...LODGING }, guesthouse: { label: 'Guesthouse', ...LODGING },
    attraction: 'Tourist attraction', eventvenue: 'Event venue', recreation: 'Recreation centre', travelagency: 'Travel agency', carrental: 'Car rental',
  }),
  ...types('food', { ...DINING, fields: ['menuCategory', 'prepStation'] }, {
    restaurant: 'Restaurant', cafe: { label: 'Café', fields: ['menuCategory', 'size'] }, bar: 'Bar', nightclub: 'Nightclub',
    bakery: { label: 'Bakery', trackBatch: true }, foodtruck: 'Food truck', quickservice: 'Quick-service spot',
  }),
  ...types('logistics', { booking: { ...JOBS, mode: 'delivery', title: 'Deliveries & Trips', resource: 'Rider / vehicle', needsService: false } }, {
    courier: 'Delivery courier / express shipping', parcelpoint: 'Parcel pick-up / drop-off point', transport: 'Transport / bus operator',
  }),
  ...types('agency', { booking: GENERAL }, { itsolutions: 'IT Services', photostudio: 'Passport photo stand', agencybanking: 'Bill payments / airtime / agency banking' }),
  ...types('social', { booking: GENERAL }, {
    clinic: { label: 'Clinic', trackBatch: true, defaultTax: 'exempt', fields: ['menuCategory'],
      booking: { mode: 'clinic', title: 'Patient Appointments', resource: 'Clinician / room', claims: true, needsService: true, service: 'Service', charge: 'Add to patient bill', rebook: true } },
    healthstore: { label: 'Health store', trackBatch: true }, school: 'School', charity: 'Charity / ticketed events',
  }),
};

export const typeOf = (key) => BUSINESS_TYPES[key] || BUSINESS_TYPES.retail;
export const sectorOf = (key) => typeOf(key).sector;
export const typesIn = (category) => Object.entries(BUSINESS_TYPES).filter(([, t]) => t.category === category);
export const categoriesIn = (sector) => Object.entries(CATEGORIES).filter(([, c]) => c.sector === sector);

/** Every type a business ticked, main one (`businessType`) first. Older accounts only have `businessType`. */
export function keysOf(doc) {
  const main = BUSINESS_TYPES[doc?.businessType] ? doc.businessType : 'retail';
  const rest = Array.isArray(doc?.businessTypes) ? doc.businessTypes : [];
  return [...new Set([main, ...rest.filter((k) => has(BUSINESS_TYPES, k) && sectorOf(k) === sectorOf(main))])];
}
export const typeLabels = (doc) => (doc?.businessType ? keysOf(doc).map((k) => BUSINESS_TYPES[k].label).join(', ') : '');

/** One combined preset: features are added together; the main type decides tax default and the first booking tab. */
export function profileOf(doc) {
  const list = keysOf(doc).map((k) => BUSINESS_TYPES[k]);
  const any = (f) => list.some((t) => t[f]);
  const bookings = [...new Map(list.filter((t) => t.booking).map((t) => [t.booking.mode, t.booking])).values()];
  return { ...list[0], trackBatch: any('trackBatch'), regulated: any('regulated'), wholesale: any('wholesale'), uom: any('uom'),
    recipes: any('recipes'), serials: any('serials'), fields: [...new Set(list.flatMap((t) => t.fields))], booking: bookings[0], bookings };
}

// ── Excel import: canonical columns + header aliases ────────────────────────
export const IMPORT_COLUMNS = [
  { key: 'name',         required: true,  aliases: ['name', 'item', 'product', 'item name', 'product name', 'description'] },
  { key: 'sku',          aliases: ['sku', 'code', 'item code', 'product code'] },
  { key: 'barcode',      aliases: ['barcode', 'ean', 'upc'] },
  { key: 'category',     aliases: ['category', 'group', 'department'] },
  { key: 'unit',         aliases: ['unit', 'uom', 'unit of measure'] },
  { key: 'price',        required: true,  type: 'number', aliases: ['price', 'selling price', 'sell price', 'unit price', 'retail price'] },
  { key: 'cost',         type: 'number', aliases: ['cost', 'cost price', 'buying price', 'purchase price'] },
  { key: 'qty',          type: 'number', aliases: ['qty', 'quantity', 'stock', 'opening stock', 'on hand'] },
  { key: 'reorderLevel', type: 'number', aliases: ['reorder level', 'min stock', 'min', 'reorder'] },
  // Text columns: "box=24@48000; sack=50" and "12=1800; 100=1700" (parsed in lib/pricing.js)
  { key: 'units',        aliases: ['selling units', 'extra units', 'pack units', 'packaging'] },
  { key: 'tiers',        aliases: ['wholesale prices', 'wholesale tiers', 'bulk prices', 'price tiers'] },
  { key: 'taxCategory',  aliases: ['tax', 'vat', 'tax category'] },
  { key: 'kind',         aliases: ['item type', 'service or product', 'kind'] },
  { key: 'batch',        aliases: ['batch', 'batch no', 'lot'] },
  { key: 'expiry',       aliases: ['expiry', 'expiry date', 'exp', 'expires'] },
];

const ALIAS = new Map(IMPORT_COLUMNS.flatMap((c) => c.aliases.map((al) => [al, c.key])));
const normHeader = (h) => String(h).trim().toLowerCase().replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ');

/** Maps a sheet's headers → canonical keys. Unmatched headers become custom fields.
 *  If two headings mean the same field (e.g. "Item" and "Description"), the first wins and the second is kept as a custom field. */
export function mapHeaders(headers) {
  const map = {}, used = new Set();
  for (const h of headers) {
    const key = ALIAS.get(normHeader(h));
    if (key && !used.has(key)) { map[h] = key; used.add(key); } else map[h] = `custom:${String(h).trim()}`;
  }
  return map;
}

export function normaliseTax(v, fallback = 'standard') {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return fallback;
  if (['0', '0%', 'zero', 'zero-rated', 'zero rated', 'zerorated'].includes(s)) return 'zero';
  if (s.startsWith('exempt') || ['ex', 'e', 'no vat', 'none'].includes(s)) return 'exempt';
  return 'standard';
}