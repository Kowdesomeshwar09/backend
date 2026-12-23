'use strict';

/** Writes reports/import_preview_<batch>.md (+ .json) and import_result_<batch>.md. */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { INSERT_ORDER } = require('./schema');

const SAMPLE_SIZE = 20;

/**
 * Up to 20 rows per table for checking by eye (plan §4). The choice is
 * pseudo-random but reproducible: rows are ordered by SHA-256 of their
 * natural key, so every run on the same inputs shows the same rows.
 */
function samples(plan) {
  if (!plan) return null;
  const out = {};
  for (const t of INSERT_ORDER) {
    const rows = (plan.tables[t] || []).map((r) => ({ r, h: crypto.createHash('sha256').update(`${t}|${r.key}`).digest('hex') }));
    rows.sort((a, b) => (a.h < b.h ? -1 : a.h > b.h ? 1 : 0));
    out[t] = rows.slice(0, SAMPLE_SIZE).map(({ r }) => ({
      key: r.key,
      file: r.file,
      row: r.rowNo,
      values: r.values,
      refs: Object.fromEntries(Object.entries(r.refs).map(([c, ref]) => [c, ref.key === null || ref.key === undefined ? null : `${ref.table}:${ref.key}`])),
    }));
  }
  return out;
}

/** Tables the plan writes outside the 23 M2 tables (must be none). */
function outsideTables(plan) {
  if (!plan) return [];
  return Object.keys(plan.tables).filter((t) => !INSERT_ORDER.includes(t) && (plan.tables[t] || []).length);
}

const SAMPLE_COLUMNS = ['lgd_code', 'code', 'ac_no', 'pc_no', 'name_en', 'name_te', 'alias', 'item_type', 'severity', 'verification_status', 'hq_latitude', 'hq_longitude', 'hq_location_status', 'village_area_count'];
const sampleLine = (s) => {
  const v = SAMPLE_COLUMNS.filter((c) => s.values[c] !== undefined && s.values[c] !== null).map((c) => `${c}=${s.values[c]}`);
  const refs = Object.entries(s.refs).filter(([c]) => c !== 'source_id' && c !== 'entity_id').map(([c, r]) => `${c}→${r}`);
  if (s.refs.entity_id) refs.push(`entity→${s.refs.entity_id}`);
  return [s.key, v.join('; '), refs.join('; '), s.file ? `${s.file}${s.row ? `:${s.row}` : ''}` : ''];
};

const fmt = (n) => (typeof n === 'number' ? n.toLocaleString('en-US') : n === null || n === undefined ? '–' : typeof n === 'object' ? JSON.stringify(n) : String(n));
const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');

function table(headers, rows) {
  return [`| ${headers.join(' | ')} |`, `|${headers.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map((c) => esc(fmt(c))).join(' | ')} |`)].join('\n');
}

function groupErrors(errors) {
  const groups = new Map();
  for (const e of errors) {
    const k = `${e.code} ${e.table || e.file || ''}`.trim();
    const g = groups.get(k) || { code: e.code, where: e.table || e.file || '', count: 0, examples: [] };
    g.count += 1;
    if (g.examples.length < 3) g.examples.push(`${e.file ? `${e.file}${e.line ? `:${e.line}` : ''} ` : ''}${e.key ? `[${e.key}] ` : ''}${e.message}`);
    groups.set(k, g);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

function previewMarkdown(ctx) {
  const { batchPublicId, mode, generatedAt, source, overlay, manifest, files, report, simulation, verification, staging } = ctx;
  const s = report.summary;
  const out = [];
  out.push(`# Geography import preview: batch \`${batchPublicId}\``, '');
  out.push(`- **Mode:** ${mode}`);
  out.push(`- **Generated (UTC):** ${generatedAt}`);
  out.push(`- **Source folder:** \`${source}\``);
  out.push(`- **Overlay folder:** ${overlay ? `\`${overlay}\` (files taken from it are marked below)` : 'none'}`);
  out.push(`- **Result:** ${report.ok ? '**VALID: 0 errors**' : `**NOT VALID: ${fmt(report.errors.length)} error(s)**`}, ${fmt(report.warnings.length)} warning(s)`);
  out.push('- **Nothing in this preview touched the master tables.**', '');
  out.push('## 1. Pre-flight', '');
  out.push(`Raw manifest \`${path.basename(manifest.manifestPath)}\`: ${manifest.matched}/${manifest.entries} files match size and SHA-256; mismatched ${manifest.mismatched.length}, missing ${manifest.missing.length}, unlisted ${manifest.unlisted.length}.`, '');
  out.push(table(['Input', 'File', 'From overlay', 'Rows', 'SHA-256'], files.map((f) => [f.id, f.file, f.fromOverlay ? 'yes' : 'no', f.rows, f.sha256])), '');
  out.push('## 2. Rows to insert (all inserts: first load)', '');
  out.push(table(['Table', 'Insert', 'Update', 'Unchanged', 'Ended'], Object.entries(s.rows).map(([t, n]) => [t, n, 0, 0, 0])), '');
  out.push('## 3. Expectation checks (proposal §12)', '');
  if (report.checks.length) out.push(table(['Check', 'Expected', 'Found', 'Result'], report.checks.map((c) => [c.name, c.expected, c.actual, c.ok ? 'OK' : c.level]))); else out.push('No expectation set (test run).');
  out.push('', '## 4. Trust levels', '');
  out.push(table(['Table.column', 'Counts'], Object.entries(s.trust).map(([k, v]) => [k, v])), '');
  out.push('## 5. Relationships (§12.2)', '');
  out.push(table(['Measure', 'Value'], Object.entries(s.relationships).map(([k, v]) => [k, v])), '');
  if (s.acMandal) out.push('', `AC↔mandal: ${fmt(s.acMandal.nameRows)} name rows → ${fmt(s.acMandal.codePairs)} code pairs, ${fmt(s.acMandal.tags)} area–AC tags; ${fmt(s.acMandal.caseOnlyNameMatches)} name row(s) matched only after case folding (§6.3); ${fmt(s.acMandal.reviewedTableMatches)} through the reviewed village-layer mandal table of reconcile_villages.py.`);
  out.push('', '## 6. Review items (all written OPEN; severity as §8)', '');
  out.push(table(['Type and severity', 'Items'], Object.entries(s.reviewSeverity).map(([k, v]) => [k, v])), '');
  const wardItems = ctx.plan ? (ctx.plan.tables.geo_review_items || []).filter((r) => ['WARD_NUMBERING', 'WARD_NUMBERS_MISSING', 'WARD_RESEARCH_DISCREPANCY'].includes(r.values.item_type)) : [];
  if (wardItems.length) {
    out.push('### Ward-numbering flags (decision F1)', '');
    out.push(table(['ULB', 'Name', 'Item type', 'Issues (source)', 'In research list', 'In ward issue file', 'Status'], wardItems.map((r) => {
      const sr = r.values.source_row;
      return [sr.ulb_lgd_code, sr.ulb_name_en, r.values.item_type,
        sr.issues.map((i) => `${i.issue}${i.numbers ? ` ${i.numbers.join(';')}` : ''}${i.rows ? ` (${i.rows} rows)` : ''} [${i.source.split(' ')[0]}]`).join('; '),
        sr.source_reference.research_list ? 'yes' : 'no', sr.source_reference.ward_issue_file ? `yes (${sr.source_reference.ward_issue_file.lines.length} rows)` : 'no', `${r.values.severity} / ${r.values.review_status}`];
    })), '');
  }
  out.push('## 7. Name aliases', '');
  out.push(table(['Entity . kind . trust', 'Aliases'], Object.entries(s.aliases).map(([k, v]) => [k, v])), '');
  const batches = (ctx.plan && ctx.plan.tables.geo_import_batches) || [];
  if (batches.length) {
    out.push('### Approved corrections (written in the same transaction, each under its own batch)', '');
    out.push(table(['Batch', 'Label', 'Rows', 'File'], batches.map((b) => [b.key, b.values.label, s.corrections[b.key], b.file])), '');
  }
  out.push('## 8. GP coordinates', '');
  out.push(table(['Measure', 'Value'], Object.entries(s.gpCoordinates).map(([k, v]) => [k, v])), '');
  out.push('## 9. Errors', '');
  if (!report.errors.length) out.push('None.'); else {
    out.push(`${fmt(report.errors.length)} error(s), grouped. The full list is in the .json file next to this preview.`, '');
    out.push(table(['Code', 'Where', 'Count', 'Examples'], groupErrors(report.errors).map((g) => [g.code, g.where, g.count, g.examples.join(' ‖ ')])));
  }
  out.push('', '## 10. Warnings', '');
  if (!report.warnings.length) out.push('None.'); else out.push(table(['Code', 'Where', 'Message'], report.warnings.map((w) => [w.code, w.table ? `${w.table} ${w.key}` : (w.file || ''), w.message])));
  out.push('', '## 11. Commit simulation (in-memory store, not MySQL)', '');
  if (!simulation) out.push('Not run.');
  else if (simulation.skipped) out.push(`Not run: ${simulation.skipped}.`);
  else {
    out.push(`- Result: **${simulation.ok ? 'committed in memory, all critical checks passed' : `failed: ${simulation.error}`}**`);
    if (simulation.written) out.push(`- Rows written in memory: ${fmt(Object.values(simulation.written).reduce((a, b) => a + b, 0))}`);
    for (const [key, c] of Object.entries(simulation.corrections || {})) out.push(`- Rows of correction ${key}: ${fmt(c.written)}, under batch id ${c.id}`);
    if (verification) out.push(`- Field-by-field verification: ${verification.ok ? 'OK' : 'FAILED'}; ${fmt(verification.differences.length)} difference(s); ${verification.checks.filter((c) => !c.ok).length} failed check(s)`);
  }
  if (staging) {
    out.push('', `Staged rows (stg_geo_*): ${fmt(Object.values(staging).reduce((a, b) => a + b, 0))}`, '');
    out.push(table(['Table', 'Planned rows', 'Staged rows', 'Equal'], Object.entries(staging).map(([t, n]) => [t, s.rows[t], n, s.rows[t] === n ? 'yes' : 'NO'])));
  }
  const outside = outsideTables(ctx.plan);
  out.push('', '## 12. Unchanged areas', '');
  out.push(outside.length
    ? `**The plan holds rows for tables outside the 23 M2 tables: ${outside.join(', ')}.**`
    : `The plan holds rows for the 23 M2 geography tables only (${INSERT_ORDER.length} tables). No row is planned for \`users\` or any RBAC, party-organisation or issue table, and no existing row of any table is updated or deleted (first load: inserts only).`);
  const smp = samples(ctx.plan);
  if (smp) {
    out.push('', `## 13. Samples (up to ${SAMPLE_SIZE} rows per table)`, '');
    out.push('Chosen by SHA-256 of the natural key, so the same inputs always give the same sample. Full values are in the .json file.', '');
    for (const t of INSERT_ORDER) {
      const list = smp[t] || [];
      out.push(`### ${t} (${fmt((ctx.plan.tables[t] || []).length)} rows)`, '');
      out.push(list.length ? table(['Key', 'Values', 'References', 'Source row'], list.map(sampleLine)) : 'No rows planned.', '');
    }
  }
  out.push('', '---', 'Next step: the batch is committed only after separate approval of this preview (proposal §11.2 step 5).', '');
  return out.join('\n');
}

function writePreview(dir, ctx) {
  fs.mkdirSync(dir, { recursive: true });
  const md = path.join(dir, `import_preview_${ctx.batchPublicId}.md`);
  const json = path.join(dir, `import_preview_${ctx.batchPublicId}.json`);
  fs.writeFileSync(md, previewMarkdown(ctx), 'utf8');
  const { summary, errors, warnings, checks, ok } = ctx.report;
  fs.writeFileSync(json, JSON.stringify({
    batchPublicId: ctx.batchPublicId, mode: ctx.mode, generatedAt: ctx.generatedAt, source: ctx.source, overlay: ctx.overlay,
    manifest: { entries: ctx.manifest.entries, matched: ctx.manifest.matched, mismatched: ctx.manifest.mismatched, missing: ctx.manifest.missing, unlisted: ctx.manifest.unlisted },
    files: ctx.files, ok, summary, checks, errors, warnings,
    outsideTables: outsideTables(ctx.plan),
    samples: samples(ctx.plan),
    simulation: ctx.simulation || null,
    verification: ctx.verification ? { ok: ctx.verification.ok, checks: ctx.verification.checks, differences: ctx.verification.differences.slice(0, 500) } : null,
  }, null, 2), 'utf8');
  return { md, json };
}

function writeResult(dir, { batchPublicId, generatedAt, verification, committed }) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `import_result_${batchPublicId}.md`);
  const lines = [`# Geography import result: batch \`${batchPublicId}\``, '', `- Generated (UTC): ${generatedAt}`, `- Commit: ${committed ? 'done' : 'not done'}`,
    `- Verification: **${verification.ok ? 'OK' : 'FAILED'}**`, '', table(['Check', 'Expected', 'Found', 'Result'], verification.checks.map((c) => [c.name, c.expected, c.actual, c.ok ? 'OK' : 'FAIL'])), ''];
  if (verification.differences.length) lines.push('## Differences (first 200)', '', table(['Table', 'Key', 'Column', 'Planned', 'Stored'], verification.differences.slice(0, 200).map((d) => [d.table, d.key, d.column || d.problem, d.planned, d.stored])));
  fs.writeFileSync(file, lines.join('\n'), 'utf8');
  return file;
}

module.exports = { writePreview, writeResult, previewMarkdown, samples, outsideTables, SAMPLE_SIZE };
