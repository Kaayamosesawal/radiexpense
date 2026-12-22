// Shared plan definitions and tier resolution used by server/efris.js and the React UI.

export const PLANS = {
  free: {
    label: 'Free',
    staff: 0,
    branches: 1,
    features: [],
  },
  silver: {
    label: 'Silver',
    staff: 3, // 4 total accounts including owner
    branches: 1,
    features: ['excelImport', 'ledgerReports'],
  },
  gold: {
    label: 'Gold',
    staff: 7, // 8 total accounts including owner
    branches: 2,
    features: ['excelImport', 'ledgerReports', 'inventoryAnalytics', 'expiryTracking', 'customColumns'],
  },
  platinum: {
    label: 'Platinum',
    staff: 11, // 12 total accounts including owner
    branches: 3,
    features: ['excelImport', 'efris', 'ledgerReports', 'inventoryAnalytics', 'expiryTracking', 'customColumns'],
  },
};

/**
 * Resolves the active plan key ('free' | 'silver' | 'gold' | 'platinum') for an account.
 * Expects { isPro, owner } as called in limitsFor().
 */
export function planOf({ isPro, owner } = {}) {
  if (!isPro || !owner) return 'free';

  const tier = String(owner.tier || owner.planTier || 'silver').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(PLANS, tier) && tier !== 'free'
    ? tier
    : 'silver';
}
