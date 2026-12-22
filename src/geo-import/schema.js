'use strict';

/**
 * Import-side description of the 23 M2 geography tables (gate G4).
 *
 * This mirrors the approved migrations (20261222000101–123). A unit test
 * (tests/geo-import/schema.test.js) replays every migration against a
 * recording stub and fails if a column, nullability, unique key, FK or
 * CHECK differs from what is written here.
 *
 * Each table has:
 *   columns   column names written by the importer (id, created_at and
 *             updated_at are set by MySQL; is_current is generated)
 *   nullable  columns that may be NULL
 *   key       the natural key used to stage, diff and resolve the row
 *   fks       column -> parent table (all RESTRICT/RESTRICT in MySQL)
 *   unique    unique keys (arrays of columns); is_current is included where
 *             the migration includes it
 *   checks    JS mirrors of the table's CHECK constraints, used by the
 *             in-memory store and by validation before anything reaches MySQL
 */

const STD_MASTER = ['public_id', 'name_en', 'name_te', 'search_key', 'status', 'verification_status',
  'valid_from', 'valid_to', 'valid_basis', 'first_seen_on', 'last_seen_on', 'source_id', 'created_batch_id', 'updated_batch_id'];
const STD_MASTER_NULL = ['name_te', 'valid_from', 'valid_to', 'valid_basis', 'updated_batch_id'];
const STD_MAP = ['verification_status', 'basis', 'link_status', 'valid_from', 'valid_to', 'valid_basis',
  'first_seen_on', 'last_seen_on', 'source_id', 'created_batch_id', 'updated_batch_id'];
const STD_MAP_NULL = ['valid_from', 'valid_to', 'valid_basis', 'updated_batch_id'];
const PROVENANCE_FKS = { source_id: 'geo_sources', created_batch_id: 'geo_import_batches', updated_batch_id: 'geo_import_batches' };

const isNull = (v) => v === null || v === undefined;
const DATE_CHECKS = {
  valid_range: (r) => isNull(r.valid_from) || isNull(r.valid_to) || r.valid_to >= r.valid_from,
  valid_basis: (r) => (isNull(r.valid_from) && isNull(r.valid_to)) || !isNull(r.valid_basis),
  seen_range: (r) => r.last_seen_on >= r.first_seen_on,
};

function master(name, extra, opts = {}) {
  return {
    name,
    kind: 'master',
    columns: ['public_id', ...extra, ...STD_MASTER.slice(1)],
    nullable: [...STD_MASTER_NULL, ...(opts.nullable || [])],
    key: opts.key || ['lgd_code'],
    fks: { ...(opts.fks || {}), ...PROVENANCE_FKS },
    unique: [['public_id'], ...(opts.unique || [])],
    checks: { ...DATE_CHECKS, ...(opts.checks || {}) },
  };
}

function mapping(name, a, b, opts = {}) {
  return {
    name,
    kind: 'mapping',
    columns: [a.col, b.col, ...(opts.extra || []), ...STD_MAP],
    nullable: [...STD_MAP_NULL, ...(opts.nullable || [])],
    key: [a.col, b.col, 'verification_status'],
    fks: { [a.col]: a.table, [b.col]: b.table, ...PROVENANCE_FKS },
    unique: [[a.col, b.col, 'verification_status', 'is_current']],
    checks: { ...DATE_CHECKS, ...(opts.checks || {}) },
  };
}

const areaCount = { village_area_count: (r) => isNull(r.village_area_count) || Number(r.village_area_count) > 0 };

const TABLES = [
  {
    name: 'geo_import_batches',
    kind: 'control',
    columns: ['public_id', 'label', 'snapshot_date', 'mode', 'files', 'counts', 'validation_report', 'backup_file',
      'run_by', 'tool_version', 'started_at', 'finished_at'],
    nullable: ['counts', 'validation_report', 'backup_file', 'finished_at'],
    key: ['public_id'],
    fks: {},
    unique: [['public_id']],
    checks: { finished_after_started: (r) => isNull(r.finished_at) || r.finished_at >= r.started_at },
  },
  {
    name: 'geo_sources',
    kind: 'control',
    columns: ['code', 'publisher', 'title', 'url', 'retrieved_on', 'published_on', 'raw_path', 'sha256', 'row_count', 'created_batch_id'],
    nullable: ['url', 'published_on', 'row_count'],
    key: ['code'],
    fks: { created_batch_id: 'geo_import_batches' },
    unique: [['code']],
    checks: { sha256_length: (r) => String(r.sha256).length === 64 },
  },
  master('states', ['lgd_code'], { unique: [['lgd_code']] }),
  master('districts', ['state_id', 'lgd_code', 'census_2011_code', 'ceo_district_no', 'short_name'], {
    nullable: ['census_2011_code', 'short_name'],
    fks: { state_id: 'states' },
    unique: [['lgd_code'], ['ceo_district_no']],
  }),
  master('revenue_divisions', ['district_id', 'lgd_code'], {
    nullable: ['lgd_code'],
    key: ['district_id', 'search_key'],
    fks: { district_id: 'districts' },
    unique: [['lgd_code'], ['district_id', 'search_key']],
  }),
  master('mandals', ['district_id', 'revenue_division_id', 'revenue_division_link_status', 'lgd_code', 'census_2011_code',
    'mandal_type', 'tgrac_objectid'], {
    nullable: ['revenue_division_id', 'revenue_division_link_status', 'census_2011_code', 'tgrac_objectid'],
    fks: { district_id: 'districts', revenue_division_id: 'revenue_divisions' },
    unique: [['lgd_code'], ['district_id', 'search_key'], ['tgrac_objectid']],
    checks: { rd_link_status: (r) => isNull(r.revenue_division_id) === isNull(r.revenue_division_link_status) },
  }),
  master('revenue_villages', ['mandal_id', 'lgd_code', 'lgd_version', 'census_2011_code', 'census_2001_code',
    'village_category', 'inhabitation', 'boundary_status', 'tgrac_objectid'], {
    nullable: ['census_2011_code', 'census_2001_code', 'tgrac_objectid'],
    fks: { mandal_id: 'mandals' },
    unique: [['lgd_code'], ['census_2011_code'], ['tgrac_objectid']],
    checks: { boundary_objectid: (r) => (r.boundary_status === 'MATCHED') === !isNull(r.tgrac_objectid) },
  }),
  master('zilla_parishads', ['district_id', 'district_link_status', 'district_link_basis', 'lgd_code', 'lgd_version'], {
    fks: { district_id: 'districts' },
    unique: [['lgd_code']],
  }),
  master('mandal_parishads', ['zilla_parishad_id', 'lgd_code', 'lgd_version'], {
    fks: { zilla_parishad_id: 'zilla_parishads' },
    unique: [['lgd_code']],
  }),
  master('gram_panchayats', ['mandal_parishad_id', 'lgd_code', 'lgd_version', 'hq_latitude', 'hq_longitude',
    'hq_location_source', 'hq_location_status', 'hq_tgrac_objectid'], {
    nullable: ['hq_latitude', 'hq_longitude', 'hq_location_source', 'hq_location_status', 'hq_tgrac_objectid'],
    fks: { mandal_parishad_id: 'mandal_parishads' },
    unique: [['lgd_code'], ['hq_tgrac_objectid']],
    checks: {
      hq_all_or_none: (r) => isNull(r.hq_latitude) === isNull(r.hq_longitude)
        && isNull(r.hq_latitude) === isNull(r.hq_location_source)
        && isNull(r.hq_latitude) === isNull(r.hq_location_status),
      hq_tgrac_objectid: (r) => !isNull(r.hq_tgrac_objectid) === (r.hq_location_source === 'TGRAC'),
    },
  }),
  mapping('gram_panchayat_villages', { col: 'gram_panchayat_id', table: 'gram_panchayats' }, { col: 'revenue_village_id', table: 'revenue_villages' }),
  master('urban_local_bodies', ['lgd_code', 'lgd_version', 'ulb_type', 'census_2001_code', 'primary_district_id', 'primary_district_source_id'], {
    nullable: ['census_2001_code', 'primary_district_id', 'primary_district_source_id'],
    fks: { primary_district_id: 'districts', primary_district_source_id: 'geo_sources' },
    unique: [['lgd_code']],
    checks: { primary_district_source: (r) => isNull(r.primary_district_id) === isNull(r.primary_district_source_id) },
  }),
  mapping('ulb_district_mappings', { col: 'urban_local_body_id', table: 'urban_local_bodies' }, { col: 'district_id', table: 'districts' }),
  mapping('ulb_villages', { col: 'urban_local_body_id', table: 'urban_local_bodies' }, { col: 'revenue_village_id', table: 'revenue_villages' }),
  master('ulb_wards', ['urban_local_body_id', 'lgd_code', 'ward_number'], {
    fks: { urban_local_body_id: 'urban_local_bodies' },
    unique: [['lgd_code']],
  }),
  master('parliamentary_constituencies', ['pc_no', 'reservation', 'delimitation_order'], {
    nullable: ['delimitation_order'],
    key: ['pc_no'],
    unique: [['pc_no']],
  }),
  master('assembly_constituencies', ['ac_no', 'reservation', 'parliamentary_constituency_id', 'ceo_district_id', 'delimitation_order'], {
    nullable: ['delimitation_order'],
    key: ['ac_no'],
    fks: { parliamentary_constituency_id: 'parliamentary_constituencies', ceo_district_id: 'districts' },
    unique: [['ac_no']],
  }),
  mapping('constituency_district_mappings', { col: 'assembly_constituency_id', table: 'assembly_constituencies' }, { col: 'district_id', table: 'districts' },
    { extra: ['village_area_count'], nullable: ['village_area_count'], checks: areaCount }),
  mapping('constituency_mandal_mappings', { col: 'assembly_constituency_id', table: 'assembly_constituencies' }, { col: 'mandal_id', table: 'mandals' },
    { extra: ['village_area_count'], nullable: ['village_area_count'], checks: areaCount }),
  mapping('constituency_village_mappings', { col: 'assembly_constituency_id', table: 'assembly_constituencies' }, { col: 'revenue_village_id', table: 'revenue_villages' }),
  {
    name: 'geo_name_aliases',
    kind: 'alias',
    columns: ['entity_type', 'entity_id', 'alias', 'alias_search_key', 'language', 'alias_kind', 'verification_status', 'basis',
      'source_id', 'created_batch_id', 'updated_batch_id'],
    nullable: ['updated_batch_id'],
    key: ['entity_type', 'entity_id', 'alias', 'language'],
    fks: PROVENANCE_FKS,
    polymorphic: { type: 'entity_type', id: 'entity_id' },
    unique: [['entity_type', 'entity_id', 'alias', 'language']],
    checks: {},
  },
  {
    name: 'geo_review_items',
    kind: 'review',
    columns: ['item_type', 'severity', 'entity_type', 'entity_id', 'source_file', 'source_row', 'recommended_resolution',
      'review_status', 'resolution_note', 'resolved_by_user_id', 'resolved_at', 'batch_id'],
    nullable: ['entity_type', 'entity_id', 'source_file', 'source_row', 'recommended_resolution', 'resolution_note',
      'resolved_by_user_id', 'resolved_at'],
    key: ['item_type', 'ref'],
    fks: { resolved_by_user_id: 'users', batch_id: 'geo_import_batches' },
    polymorphic: { type: 'entity_type', id: 'entity_id' },
    unique: [],
    checks: {
      entity_pair: (r) => isNull(r.entity_type) === isNull(r.entity_id),
      resolved_at: (r) => (r.review_status === 'OPEN') === isNull(r.resolved_at),
      resolver: (r) => (r.review_status === 'OPEN') === isNull(r.resolved_by_user_id),
    },
  },
  {
    name: 'geo_change_events',
    kind: 'event',
    columns: ['entity_type', 'entity_id', 'change_type', 'old_values', 'new_values', 'valid_from', 'valid_basis', 'observed_on',
      'batch_id', 'source_id'],
    nullable: ['old_values', 'new_values', 'valid_from', 'valid_basis'],
    key: ['entity_type', 'entity_id', 'change_type', 'observed_on'],
    fks: { batch_id: 'geo_import_batches', source_id: 'geo_sources' },
    polymorphic: { type: 'entity_type', id: 'entity_id' },
    unique: [],
    checks: {
      values_present: (r) => !isNull(r.old_values) || !isNull(r.new_values),
      valid_basis: (r) => isNull(r.valid_from) || !isNull(r.valid_basis),
    },
  },
];

const BY_NAME = Object.fromEntries(TABLES.map((t) => [t.name, t]));

/** First-load insert order: proposal §4.7 / §11.2 step 6 (also the migration order). */
const INSERT_ORDER = TABLES.map((t) => t.name);

/** Tables whose rows the import creates (everything except the change log, empty at first load). */
const GEO_TABLES = INSERT_ORDER;

/** Tables that may be the target of a polymorphic entity reference (the migration ENUMs). */
const ALIAS_ENTITY_TYPES = ['states', 'districts', 'revenue_divisions', 'mandals', 'revenue_villages', 'zilla_parishads',
  'mandal_parishads', 'gram_panchayats', 'urban_local_bodies', 'ulb_wards', 'parliamentary_constituencies', 'assembly_constituencies'];
const REVIEW_ENTITY_TYPES = [...ALIAS_ENTITY_TYPES, 'gram_panchayat_villages', 'ulb_district_mappings', 'ulb_villages',
  'constituency_district_mappings', 'constituency_mandal_mappings', 'constituency_village_mappings'];

const ENUMS = {
  status: ['ACTIVE', 'INACTIVE'],
  verification_status_master: ['VERIFIED', 'DERIVED', 'UNVERIFIED', 'CONFLICT'],
  verification_status_link: ['VERIFIED', 'DERIVED', 'UNVERIFIED'],
  link_status: ['CURRENT', 'ENDED'],
  mandal_type: ['RURAL', 'URBAN'],
  village_category: ['RURAL', 'URBAN', 'BOTH', 'UNMAPPED'],
  inhabitation: ['INHABITED', 'UNINHABITED'],
  boundary_status: ['MATCHED', 'CANDIDATE', 'NONE'],
  ulb_type: ['MUNICIPAL_CORPORATION', 'MUNICIPALITY'],
  reservation: ['GEN', 'SC', 'ST'],
  language: ['en', 'te'],
  alias_kind: ['SPELLING_VARIANT', 'FORMER_NAME', 'ALTERNATE_NAME'],
  severity: ['OPEN', 'INFO'],
  review_status: ['OPEN', 'RESOLVED', 'DISMISSED'],
  batch_mode: ['DRY_RUN', 'COMMITTED', 'ROLLED_BACK', 'FAILED'],
};

/** Column widths that the importer must respect (VARCHAR/CHAR lengths in the migrations). */
const WIDTHS = {
  name_en: 150, name_te: 150, search_key: 150, valid_basis: 255, basis: 255, district_link_basis: 255,
  census_2011_code: 10, census_2001_code: 20, short_name: 20, hq_location_source: 30, delimitation_order: 255,
  alias: 255, alias_search_key: 255, item_type: 60, source_file: 500, code: 80, publisher: 150, title: 255,
  url: 1000, raw_path: 500, label: 150, backup_file: 500, run_by: 100, tool_version: 50,
};
const WARD_WIDTHS = { name_en: 255, name_te: 255, search_key: 255 };

module.exports = { TABLES, BY_NAME, INSERT_ORDER, GEO_TABLES, ALIAS_ENTITY_TYPES, REVIEW_ENTITY_TYPES, ENUMS, WIDTHS, WARD_WIDTHS };
