// Round half up on the shortest decimal string (R20), like oracle/num.py: integer scaling, no float arithmetic on the digits.
export function roundHalfUp(x, places) {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(x));
  if (!m) throw new Error(`cannot round ${x}`);
  const [, sign, int, frac = '', exp = '0'] = m;
  const digits = BigInt(int + frac);
  const shift = Number(exp) - frac.length + places; // x * 10^places = digits * 10^shift
  let q;
  if (shift >= 0) q = digits * 10n ** BigInt(shift);
  else {
    const d = 10n ** BigInt(-shift);
    q = digits / d;
    if (2n * (digits % d) >= d) q += 1n; // a tie goes away from zero
  }
  return q === 0n ? 0 : Number(`${sign}${q}e-${places}`);
}
