// In-store EAN-13 codes start with 2, a prefix reserved for internal use.
export function newBarcode(taken = new Set()) {
  let code;
  do {
    const body = '2' + Array.from(crypto.getRandomValues(new Uint8Array(11)), (n) => n % 10).join('');
    const sum = [...body].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
    code = body + ((10 - (sum % 10)) % 10);
  } while (taken.has(code));
  return code;
}