// Shared by the app (src/) and the server (server.js).
export const MAX_TEAM = 8; // team accounts per Pro owner

// Access areas a team account can hold. A user can hold one, two or all three.
export const MODULES = {
  pos: { label: 'POS', hint: 'Sell, take payments, print receipts' },
  inventory: { label: 'Inventory', hint: 'Products, stock, restocking, purchases' },
  books: { label: 'Books', hint: 'Journal, finance reports, supplier payments' },
};

export const validRoles = (r) =>
  Array.isArray(r) && r.length > 0 && new Set(r).size === r.length && r.every((x) => Object.hasOwn(MODULES, x));