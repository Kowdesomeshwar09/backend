'use strict';

/**
 * geo_sources registry (proposal §2.3). One row per official or GIS source.
 * The SHA-256 comes from reports/raw_manifest.json: for a single file it is
 * that file's hash; for a multi-page TGRAC layer it is the SHA-256 of the
 * sorted "path sha256" lines of every manifest entry in the layer folder, so
 * any changed page changes the source hash. Rows are immutable (§2.3).
 */

const crypto = require('crypto');

const LGD = 'Ministry of Panchayati Raj: Local Government Directory (LGD)';
const TGRAC = 'Telangana Remote Sensing Applications Centre (TGRAC), AdministrativeInfoSystem GIS';
const CEO = 'Chief Electoral Officer, Telangana';
const LGD_URL = 'https://lgdirectory.gov.in/';
const TGRAC_URL = 'https://tgrac.telangana.gov.in/arcgis/rest/services/AdministrativeInfoSystem_Folder/';
const CEO_URL = 'https://ceotelangana.nic.in/';
const RETRIEVED = '2026-12-21';
const TG = 'raw/tgrac-gis/attributes_2026-12-21/';

const SOURCES = [
  { code: 'LGD_DISTRICTS_PDF', publisher: LGD, title: 'Districts of Telangana State (owner-supplied print, 21-12-2026)', url: LGD_URL, raw: 'raw/lgd/user-supplied/Districts of Telangana State.pdf' },
  { code: 'LGD_SUBDISTRICTS_PDF', publisher: LGD, title: 'Sub-districts of Telangana (owner-supplied print, 21-12-2026)', url: LGD_URL, raw: 'raw/lgd/user-supplied/Sub Districts of Ranga Reddy(District)  Telangana(State).pdf' },
  { code: 'LGD_VILLAGES_XLSX', publisher: LGD, title: 'All Villages of Telangana (State Code: 36)', url: LGD_URL, raw: 'raw/lgd/user-supplied/Villageof_Specific_State_2026-12-21_16-08-51.xlsx' },
  { code: 'LGD_PRI_XLSX', publisher: LGD, title: 'PRI Local bodies of Telangana (State Code: 36)', url: LGD_URL, raw: 'raw/lgd/user-supplied/Pri_Lb_Specific_State_2026-12-21_16-10-17.xlsx' },
  { code: 'LGD_VILLAGE_GP_XLSX', publisher: LGD, title: 'Village To Gram Panchayat Mapping Of Telangana State', url: LGD_URL, raw: 'raw/lgd/user-supplied/Village_Gram_Panchayat_Mapping_2026-12-21_16-11-32.xlsx' },
  { code: 'LGD_ULBS_XLSX', publisher: LGD, title: 'Urban Local bodies of Telangana (State Code: 36)', url: LGD_URL, raw: 'raw/lgd/user-supplied/Ulb_Specific_State_2026-12-21_16-12-17.xlsx' },
  { code: 'LGD_WARDS_XLSX', publisher: LGD, title: 'Wards of Urban local bodies, Telangana State', url: LGD_URL, raw: 'raw/lgd/user-supplied/U_Lbwardfor_State_2026-12-21_16-13-07.xlsx' },
  { code: 'TGRAC_L28_DISTRICTS', publisher: TGRAC, title: 'Layer 28: District Boundary (attributes)', url: TGRAC_URL, raw: `${TG}layer_28_districts` },
  { code: 'TGRAC_L25_REVENUE_DIVISIONS', publisher: TGRAC, title: 'Layer 25: Revenue Division Boundary (attributes)', url: TGRAC_URL, raw: `${TG}layer_25_revenue_divisions` },
  { code: 'TGRAC_L26_MANDALS', publisher: TGRAC, title: 'Layer 26: Mandal Boundary (attributes)', url: TGRAC_URL, raw: `${TG}layer_26_mandals` },
  { code: 'TGRAC_L27_VILLAGES', publisher: TGRAC, title: 'Layer 27: Village Boundary (attributes, incl. AC tags)', url: TGRAC_URL, raw: `${TG}layer_27_villages` },
  { code: 'TGRAC_L10_GP_HQ', publisher: TGRAC, title: 'Layer 10: Gram Panchayat headquarters points (attributes)', url: TGRAC_URL, raw: `${TG}layer_10_gram_panchayat_hq` },
  { code: 'TGRAC_L22_ULBS', publisher: TGRAC, title: 'Layer 22: Urban Local Bodies (attributes)', url: TGRAC_URL, raw: `${TG}layer_22_urban_local_bodies` },
  { code: 'CEO_ELECTORS_SSR_2025', publisher: CEO, title: 'Electors Summary, SSR-2025 Final Rolls (AC names and CEO district numbers)', url: CEO_URL, raw: 'raw/ceo-telangana/Electors Summary - SSR-2025_Final_Rolls.pdf' },
  { code: 'CEO_ACLIST', publisher: CEO, title: 'List of Assembly Constituencies (aclist.pdf)', url: CEO_URL, raw: 'raw/ceo-telangana/aclist.pdf' },
  { code: 'CEO_PCLIST', publisher: CEO, title: 'List of Parliamentary Constituencies (pclist.pdf)', url: CEO_URL, raw: 'raw/ceo-telangana/pclist.pdf' },
];

/** Builds the geo_sources rows from the verified manifest. Unknown raw paths are errors, never guesses. */
function buildSources(manifest, rowCounts = {}) {
  const rows = [];
  const errors = [];
  for (const s of SOURCES) {
    const single = manifest.byPath[s.raw];
    let sha;
    if (single) {
      sha = single.sha256;
    } else {
      const inFolder = Object.values(manifest.byPath).filter((e) => e.path.startsWith(`${s.raw}/`)).sort((a, b) => (a.path < b.path ? -1 : 1));
      if (!inFolder.length) { errors.push(`source ${s.code}: ${s.raw} is not in the raw manifest`); continue; }
      sha = crypto.createHash('sha256').update(inFolder.map((e) => `${e.path} ${e.sha256}\n`).join('')).digest('hex');
    }
    rows.push({
      table: 'geo_sources',
      key: s.code,
      values: { code: s.code, publisher: s.publisher, title: s.title, url: s.url, retrieved_on: RETRIEVED, published_on: null, raw_path: s.raw, sha256: sha, row_count: rowCounts[s.code] === undefined ? null : String(rowCounts[s.code]) },
      refs: {},
      trust: {},
      file: 'reports/raw_manifest.json',
      rowNo: null,
      errors: [],
      warnings: [],
    });
  }
  return { rows, errors };
}

module.exports = { SOURCES, buildSources };
