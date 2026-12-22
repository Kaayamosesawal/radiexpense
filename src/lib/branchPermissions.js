export const BRANCH_MANAGER_PERMS = new Set([
  'sell', 'refund', 'override_price', 'receive', 'adjust', 'writeoff',
  'manage_inventory', 'view_reports', 'close_shift', 'expenses',
  'approve_bills', 'manage_deposits', 'manage_folios', 'manage_kitchen',
  'manage_clinic_claims', 'manage_branch_team',
]);

const ROLE_MAP = {
  owner: new Set(['*']),
  admin: new Set(['*']),
  branch_manager: BRANCH_MANAGER_PERMS,
  manager: new Set([
    'sell', 'refund', 'override_price', 'receive', 'adjust', 'writeoff',
    'manage_inventory', 'view_reports', 'close_shift', 'expenses',
    'manage_deposits', 'manage_kitchen',
  ]),
  accountant: new Set(['view_reports', 'expenses', 'approve_bills', 'lock_period', 'manage_clinic_claims']),
  storekeeper: new Set(['receive', 'adjust', 'manage_inventory']),
  cashier: new Set(['sell', 'close_shift']),
};

export function canInBranch({ role, bizCan, permission, targetBranchId, assignedBranchId, isOwner }) {
  if (isOwner || role === 'owner' || role === 'admin') return true;
  if (targetBranchId && assignedBranchId && targetBranchId !== assignedBranchId) return false;
  if (typeof bizCan === 'function' && bizCan(permission)) return true;
  const set = ROLE_MAP[role];
  if (!set) return false;
  return set.has('*') || set.has(permission);
}
