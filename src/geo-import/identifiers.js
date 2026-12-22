'use strict';

/**
 * Identifier handling (U7, U8, V10). Identifiers stay strings from file to
 * database: no parseInt/Number/parseFloat ever touches a code, so leading
 * zeros, scientific notation and decimals can never be silently converted.
 * Each parser returns { value, error } and never throws.
 *
 *   blank / whitespace-only        -> null (never '')            (U7)
 *   LGD's "0" placeholder          -> null where the field allows it (V10)
 *   '4.0102E7', '501.0', '-5', '5a' -> error (malformed identifier) (U8)
 */

const INT_UNSIGNED_MAX = '4294967295';
const SMALLINT_UNSIGNED_MAX = '65535';
const TINYINT_UNSIGNED_MAX = '255';

/** Compares two digit strings without leading zeros as numbers. */
function digitsLte(a, b) {
  return a.length < b.length || (a.length === b.length && a <= b);
}

function blank(raw) {
  return raw === null || raw === undefined || String(raw).trim() === '';
}

/**
 * A positive integer code (LGD codes, versions, CEO numbers, OBJECTIDs).
 * opts.max: digit string upper bound; opts.zeroIsNull: LGD writes 0 for "none";
 * opts.required: blank is an error.
 */
function parseCode(raw, opts = {}) {
  const { max = INT_UNSIGNED_MAX, zeroIsNull = false, required = true, label = 'code' } = opts;
  if (blank(raw)) return required ? { value: null, error: `${label} is missing` } : { value: null, error: null };
  const s = String(raw).trim();
  if (s === '0' && zeroIsNull) return required ? { value: null, error: `${label} is 0 (no value)` } : { value: null, error: null };
  if (!/^[1-9][0-9]*$/.test(s)) return { value: null, error: `${label} ${JSON.stringify(String(raw))} is not a plain positive integer` };
  if (!digitsLte(s, max)) return { value: null, error: `${label} ${s} exceeds ${max}` };
  return { value: s, error: null };
}

/**
 * A Census code kept as text (V10): digits only, an exact width when given,
 * '0' means "no code". Scientific notation such as '4.0102E7' is an error (U8).
 */
function parseCensusCode(raw, opts = {}) {
  const { width = null, minLen = 1, maxLen = 20, label = 'census code' } = opts;
  if (blank(raw)) return { value: null, error: null };
  const s = String(raw).trim();
  if (s === '0') return { value: null, error: null };
  if (!/^[0-9]+$/.test(s)) return { value: null, error: `${label} ${JSON.stringify(String(raw))} is not digits only` };
  if (width !== null && s.length !== width) return { value: null, error: `${label} ${s} is not ${width} digits` };
  if (s.length < minLen || s.length > maxLen) return { value: null, error: `${label} ${s} has ${s.length} digits (allowed ${minLen}-${maxLen})` };
  if (/^0+$/.test(s)) return { value: null, error: null };
  return { value: s, error: null };
}

/**
 * A coordinate given as text (TGRAC stores Lattitude/Longitude as strings).
 * Returned exactly as written (no float rounding); DECIMAL(16,13) allows at
 * most 3 integer digits and 13 decimals. Bounds are compared on the exact
 * decimal text via a scaled BigInt, never via a float.
 */
function parseCoordinate(raw, { min, max, label = 'coordinate' }) {
  if (blank(raw)) return { value: null, error: `${label} is missing`, kind: 'NOT_NUMERIC' };
  const s = String(raw).trim();
  const m = /^(-?)([0-9]{1,3})(?:\.([0-9]{1,13}))?$/.exec(s);
  if (!m) return { value: null, error: `${label} ${JSON.stringify(String(raw))} is not a decimal with at most 3 integer and 13 decimal digits`, kind: 'NOT_NUMERIC' };
  const scaled = (txt) => {
    const [i, f = ''] = txt.replace('-', '').split('.');
    const v = BigInt(i + f.padEnd(13, '0'));
    return txt.startsWith('-') ? -v : v;
  };
  const v = scaled(s);
  if (v < scaled(String(min)) || v > scaled(String(max))) {
    return { value: null, error: `${label} ${s} is outside ${min}–${max}`, kind: 'OUT_OF_BOUNDS' };
  }
  return { value: s, error: null, kind: null };
}

module.exports = {
  parseCode, parseCensusCode, parseCoordinate, blank, digitsLte,
  INT_UNSIGNED_MAX, SMALLINT_UNSIGNED_MAX, TINYINT_UNSIGNED_MAX,
};
