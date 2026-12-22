'use strict';

/**
 * Strict RFC 4180 CSV reader. Every value stays the exact text of the file:
 * nothing is converted to a number, so identifiers keep their digits.
 */

class CsvError extends Error {}

function parseCsv(text, fileLabel = 'csv') {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.includes('\uFFFD')) throw new CsvError(`${fileLabel}: contains U+FFFD (the file is not valid UTF-8)`);
  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  let line = 1;
  let recordLine = 1;
  const endField = () => { row.push(field); field = ''; };
  const endRow = () => { endField(); records.push({ line: recordLine, cells: row }); row = []; recordLine = line; };
  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i += 1;
        const next = text[i];
        if (next !== undefined && next !== ',' && next !== '\n' && next !== '\r') {
          throw new CsvError(`${fileLabel} line ${line}: text after a closing quote`);
        }
        continue;
      }
      if (ch === '\n') line += 1;
      field += ch; i += 1; continue;
    }
    if (ch === '"') {
      if (field !== '') throw new CsvError(`${fileLabel} line ${line}: quote inside an unquoted field`);
      inQuotes = true; i += 1; continue;
    }
    if (ch === ',') { endField(); i += 1; continue; }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      i += 1; line += 1;
      endRow();
      continue;
    }
    field += ch; i += 1;
  }
  if (inQuotes) throw new CsvError(`${fileLabel}: unterminated quoted field starting before line ${line}`);
  if (field !== '' || row.length) endRow();
  if (!records.length) throw new CsvError(`${fileLabel}: empty file`);
  const header = records[0].cells;
  if (new Set(header).size !== header.length) throw new CsvError(`${fileLabel}: duplicate column names`);
  const rows = [];
  for (let r = 1; r < records.length; r += 1) {
    const { cells, line: ln } = records[r];
    if (cells.length === 1 && cells[0] === '') continue; // blank line
    if (cells.length !== header.length) {
      throw new CsvError(`${fileLabel} line ${ln}: ${cells.length} fields, header has ${header.length}`);
    }
    const record = {};
    header.forEach((h, k) => { record[h] = cells[k]; });
    rows.push({ rowNo: r, line: ln, record });
  }
  return { header, rows };
}

function requireColumns(parsed, columns, fileLabel) {
  const missing = columns.filter((c) => !parsed.header.includes(c));
  if (missing.length) throw new CsvError(`${fileLabel}: missing column(s) ${missing.join(', ')}`);
}

module.exports = { parseCsv, requireColumns, CsvError };
