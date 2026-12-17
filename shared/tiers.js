// Shared by the React app (UI gating) and the Node server (real enforcement).
export const PAY_URL = 'https://slirus.com/pay';

// Silver / Gold / Platinum are all "Pro" — they differ only in length of access.
export const TIERS = {
  silver:   { label: 'Silver',   months: 1,  billingCycle: 'monthly'   },
  gold:     { label: 'Gold',     months: 3,  billingCycle: 'quarterly' },
  platinum: { label: 'Platinum', months: 12, billingCycle: 'yearly'    },
};

export const FREE_LIMITS = { products: 100, branches: 1, staff: 2, excelImport: false, efris: false, ledgerReports: false };
export const PRO_LIMITS  = { products: Infinity, branches: Infinity, staff: Infinity, excelImport: true, efris: true, ledgerReports: true };

export const GRACE_DAYS = 3; // matches the server's expiry sweep

export function isProActive(userDoc, now = Date.now()) {
  if (!userDoc || userDoc.plan !== 'pro' || userDoc.planStatus !== 'active') return false;
  const exp = userDoc.planExpiresAt?.toMillis ? userDoc.planExpiresAt.toMillis()
            : userDoc.planExpiresAt?.toDate ? userDoc.planExpiresAt.toDate().getTime()
            : userDoc.planExpiresAt ? new Date(userDoc.planExpiresAt).getTime() : 0;
  return exp + GRACE_DAYS * 864e5 > now;
}
export const limitsFor = (userDoc) => (isProActive(userDoc) ? PRO_LIMITS : FREE_LIMITS);

export const payLink = ({ uid, tier, email }) =>
  `${PAY_URL}?app=radiexpense&tier=${tier}&uid=${encodeURIComponent(uid)}${email ? `&email=${encodeURIComponent(email)}` : ''}`;

// ── Roles ───────────────────────────────────────────────────────────────────
export const ROLE_PERMISSIONS = {
  owner:       ['*'],
  manager:     ['sell', 'refund', 'override_price', 'receive', 'adjust', 'writeoff', 'manage_inventory', 'view_reports', 'close_shift', 'expenses'],
  accountant:  ['view_reports', 'expenses', 'approve_bills', 'lock_period'],
  storekeeper: ['receive', 'adjust', 'manage_inventory'],
  cashier:     ['sell', 'close_shift'],
};
export const can = (role, perm) => {
  const p = ROLE_PERMISSIONS[String(role || '').toLowerCase()] || [];
  return p.includes('*') || p.includes(perm);
};

// ── Business-type presets (inventory fields the user can still customise) ───
export const BUSINESS_TYPES = {
  pharmacy:   { label: 'Pharmacy',        trackBatch: true,  defaultTax: 'exempt',   fields: ['genericName', 'strength', 'dosageForm', 'prescriptionOnly'] },
  restaurant: { label: 'Restaurant',      trackBatch: false, defaultTax: 'standard', fields: ['menuCategory', 'recipe', 'prepStation'], recipes: true },
  cafe:       { label: 'Café',            trackBatch: false, defaultTax: 'standard', fields: ['menuCategory', 'recipe', 'size'], recipes: true },
  retail:     { label: 'Retail shop',     trackBatch: false, defaultTax: 'standard', fields: ['brand', 'size', 'color'] },
  supermarket:{ label: 'Supermarket',     trackBatch: true,  defaultTax: 'standard', fields: ['brand', 'aisle', 'weighed'] },
  wholesale:  { label: 'Wholesale shop',  trackBatch: false, defaultTax: 'standard', fields: ['brand', 'packSize', 'wholesalePrice'], uom: true },
};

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
  { key: 'taxCategory',  aliases: ['tax', 'vat', 'tax category'] },
  { key: 'batch',        aliases: ['batch', 'batch no', 'lot'] },
  { key: 'expiry',       aliases: ['expiry', 'expiry date', 'exp', 'expires'] },
];

/** Maps a sheet's headers → canonical keys. Unmatched headers become custom fields. */
export function mapHeaders(headers) {
  const norm = (s) => String(s).trim().toLowerCase().replace(/[_\-]+/g, ' ');
  const map = {};
  for (const h of headers) {
    const col = IMPORT_COLUMNS.find((c) => c.aliases.includes(norm(h)));
    map[h] = col ? col.key : `custom:${String(h).trim()}`;
  }
  return map;
}

export function normaliseTax(v, fallback = 'standard') {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return fallback;
  if (['0', '0%', 'zero', 'zero-rated', 'zero rated'].includes(s)) return 'zero';
  if (['exempt', 'ex', 'e'].includes(s)) return 'exempt';
  return 'standard';
}
