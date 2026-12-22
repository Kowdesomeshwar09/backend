'use strict';

/** Text rules shared by staging and validation. */

/** Proposal §2.2: search_key = name_en as upper-case letters only. */
function searchKey(name) {
  return String(name || '').toUpperCase().replace(/[^A-Z]/g, '');
}

/** Collapses internal whitespace and trims; '' becomes null (U7). */
function cleanText(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).replace(/\s+/g, ' ').trim();
  return s === '' ? null : s;
}

const TELUGU = /[\u0C00-\u0C7F]/;
const MOJIBAKE = /[\u00C0-\u00FF][\u0080-\u00BF]/; // UTF-8 bytes read as Latin-1, e.g. "à°"

/** Problems with a Telugu name, or null. Telugu bytes must arrive unchanged. */
function teluguProblem(s) {
  if (s === null) return null;
  if (s.includes('\uFFFD')) return 'contains U+FFFD (invalid UTF-8)';
  if (MOJIBAKE.test(s)) return 'looks like mis-decoded UTF-8';
  if (!TELUGU.test(s)) return 'contains no Telugu letters';
  return null;
}

/** Length in characters as MySQL counts them for utf8mb4 VARCHAR (code points). */
function charLength(s) {
  return s === null || s === undefined ? 0 : Array.from(String(s)).length;
}

/** Strips a trailing " (SC)" / "(ST)" that only repeats the reservation column. */
function stripReservationSuffix(name, reservation) {
  if (!name || reservation === 'GEN') return name;
  const re = new RegExp(`\\s*\\(${reservation}\\)\\s*$`);
  return name.replace(re, '');
}

module.exports = { searchKey, cleanText, teluguProblem, charLength, stripReservationSuffix };
