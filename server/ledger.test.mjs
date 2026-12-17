import assert from 'node:assert';
import * as L from '../shared/ledger.js';
const s = L.splitVat(11800, 'standard'); assert.deepEqual([s.net, s.vat], [10000, 1800]);
const je = L.saleEntry({ uid: 'u', branchId: 'main', saleId: 'S1', tenders: [{ method: 'cash', amount: 5000 }, { method: 'mtn_momo', amount: 6800 }], net: 10000, vat: 1800, cogs: 7000 });
assert.equal(je.totalDebit, je.totalCredit); assert.equal(je.totalDebit, 11800 + 7000);
assert.throws(() => L.assertBalanced([{ debit: 10, credit: 0 }, { debit: 0, credit: 9 }]));
for (const e of [L.returnEntry({uid:'u',branchId:'m',returnId:'R',refundMethod:'cash',net:100,vat:18,cogs:60,restock:false}), L.receiptEntry({uid:'u',branchId:'m',grnId:'G',total:500}), L.adjustmentEntry({uid:'u',branchId:'m',adjId:'A',value:-300}), L.shiftVarianceEntry({uid:'u',branchId:'m',shiftId:'Z',variance:-2000})]) assert.equal(e.totalDebit, e.totalCredit);
console.log('ledger tests passed');
