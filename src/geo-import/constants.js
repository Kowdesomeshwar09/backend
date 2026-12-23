'use strict';

/**
 * Fixed values for the M2 first load (gate G4).
 *
 * Every expected count comes from the approved proposal (revision 4, §2.5,
 * §6, §8, §12) and reports/m2_final_audit.json. A mismatch is an ERROR: the
 * importer never adjusts an expectation to fit the data.
 */

const TOOL_VERSION = 'geo-import 1.1.0 (M2 G6, correction 1)';
const SNAPSHOT_DATE = '2026-12-21'; // observation date of every first-load row (§7.1)

/** V7: coordinate bounds enforced by the import, not by the schema. */
const COORDINATE_BOUNDS = { latMin: 15.5, latMax: 20.5, lonMin: 77.0, lonMax: 81.5 };

/** Exact counts for the real 21-12-2026 snapshot. Tests pass their own. */
const EXPECTED = {
  rows: {
    geo_import_batches: 2, // the import and M2 correction 1
    states: 1,
    districts: 33,
    revenue_divisions: 76,
    mandals: 621,
    revenue_villages: 11450,
    zilla_parishads: 31,
    mandal_parishads: 565,
    gram_panchayats: 12760,
    gram_panchayat_villages: 15691,
    urban_local_bodies: 161,
    ulb_district_mappings: 0,
    ulb_villages: 0,
    ulb_wards: 3453,
    parliamentary_constituencies: 17,
    assembly_constituencies: 119,
    constituency_district_mappings: 171,
    constituency_mandal_mappings: 689,
    constituency_village_mappings: 10605,
    geo_name_aliases: 1925, // 1,921 from the source files + 4 of M2 correction 1
    geo_review_items: 8409, // 8,405 from the source files + 4 of M2 correction 1
    geo_change_events: 0,
  },
  breakdown: {
    'mandals.mandal_type': { RURAL: 575, URBAN: 46 },
    'revenue_villages.boundary_status': { MATCHED: 10603, CANDIDATE: 184, NONE: 663 },
    'revenue_villages.verification_status': { VERIFIED: 11448, CONFLICT: 2 },
    'assembly_constituencies.reservation': { GEN: 88, SC: 19, ST: 12 },
    'urban_local_bodies.ulb_type': { MUNICIPAL_CORPORATION: 11, MUNICIPALITY: 150 },
  },
  gpCoordinates: { withCoordinate: 7111, without: 5649, notMatched: 5645, twoCandidatePoints: 4 },
  /** §12.3: DERIVED rows, exactly. */
  derived: {
    constituency_district_mappings: 171,
    constituency_mandal_mappings: 689,
    constituency_village_mappings: 10605,
    'zilla_parishads.district_link_status': 31,
    'gram_panchayats.hq_location_status': 7111,
  },
  /** UNVERIFIED rows: 76 divisions and every mandal->division link (TGRAC only), GHMC, the 3 possible renames and the 4 CEO spellings of M2 correction 1. */
  unverified: {
    revenue_divisions: 76,
    'mandals.revenue_division_link_status': 621,
    geo_name_aliases: 8,
  },
  conflict: { revenue_villages: 2 },
  acMandalAreaTags: 10959,
  relationships: {
    acsCrossingDistrict: 43,
    mandalsSplitBetweenAcs: 55,
    villagesWithSeveralGps: 3639,
    gpsWithSeveralVillages: 2001,
    ulbsWithoutWards: 25,
    acsPerPc: 7,
  },
  reviewItems: {
    VILLAGE_CANDIDATE_BOUNDARY: 184,
    VILLAGE_NO_BOUNDARY: 663,
    TGRAC_AREA_UNCODED: 320,
    VILLAGE_DISTRICT_CONFLICT: 2,
    TGRAC_STALE_DISTRICT_CODE: 23,
    VILLAGE_MANDAL_CONFLICT: 96,
    VILLAGE_POSSIBLE_RENAME: 3,
    VILLAGE_SAME_NAME_IN_MANDAL: 93,
    VILLAGE_WITHOUT_GP: 1133,
    GP_POINT_UNMATCHED: 5836,
    GP_TWO_CANDIDATE_POINTS: 4,
    GP_POINT_OUT_OF_BOUNDS: 0,
    GP_POINT_NOT_NUMERIC: 0,
    ULB_NAME_CANDIDATE: 9,
    ULB_TGRAC_ONLY: 5,
    ULB_WITHOUT_WARDS: 25,
    GHMC_ALIAS_UNVERIFIED: 1,
    // Decision F1 (22-12-2026): every ULB named by the research list (7) or the ward issue file (6): 8 ULBs.
    WARD_NUMBERING: 5, // in both lists: Nereducharla, Thirumalagiri, Medak, Mahabubabad, Warangal
    WARD_NUMBERS_MISSING: 2, // research list only: Bhainsa, Palwancha
    WARD_RESEARCH_DISCREPANCY: 1, // ward issue file only: Bhupalpalle
    PC_NAME_DISCREPANCY: 4, // M2 correction 1: PCs 5, 13, 14, 16
  },
  /** Rows that each approved correction adds, by the public_id of its batch. */
  corrections: {
    '56bb34c5-45b1-4806-9615-10c68be6535c': { geo_name_aliases: 4, geo_review_items: 4 },
  },
  wardIssueRows: 91,
  /** Decision F1: the two lists and their union. */
  wardFlags: { ulbs: 8, researchList: 7, issueFileUlbs: 6 },
  reviewSeverity: {
    'VILLAGE_WITHOUT_GP.INFO': 786,
    'VILLAGE_WITHOUT_GP.OPEN': 347,
  },
  rawManifestEntries: 110,
};

/** Statuses written by the first load; resolution only ever happens later, by a signed-in user (G1 decision C). */
const REVIEW_STATUS_AT_IMPORT = 'OPEN';

module.exports = { TOOL_VERSION, SNAPSHOT_DATE, COORDINATE_BOUNDS, EXPECTED, REVIEW_STATUS_AT_IMPORT };
