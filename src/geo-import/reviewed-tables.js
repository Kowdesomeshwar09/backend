'use strict';

/**
 * Hand-reviewed lookup tables that the approved M2 reconciliation already uses.
 * They are copied verbatim, not extended: the importer adds no match of its own.
 * tests/geo-import/reviewed-tables.test.js fails if this copy differs from the
 * source script (when the data folder is present).
 *
 * VILLAGE_MANDAL_ALIAS: database/master-data/m2-geography/scripts/reconcile_villages.py
 * "Reviewed by hand on 21-12-2026: mandal spelling in the TGRAC *village* layer ->
 * mandal name in the TGRAC *mandal* layer, same district." Key: district name +
 * village-layer mandal name as upper-case letters only.
 */
const VILLAGE_MANDAL_ALIAS = {
  'Wanaparthy|AMARACHINTA': 'Amarchintha',
  'Jogulamba Gadwal|UNDAVELLI': 'Undavelly',
  'Jogulamba Gadwal|WADDEPALLE': 'Waddepally',
  'Siddipet|KUKNOORPALLY': 'Kukunoorpally',
  'Nagarkurnool|UPPUNUNTHALA': 'Uppunuthala',
  'Khammam|KAMEPALLI': 'Kamepally',
  'Khammam|ENKURU': 'Enkoor',
  'Nirmal|DASTUARABAD': 'Dasturabad',
  'Bhadradri Kothagudem|PALAWANCHA': 'Palvancha',
  'Hanumakonda|KHAZIPET': 'Khaazipet',
  'Hanumakonda|INAVOLE': 'Inavolu',
  'Jagtial|KORATLA': 'Korutla',
  'Rajanna Sircilla|CHANDURTHI': 'Chendurthi',
  'Rajanna Sircilla|YELLAREDDYPETA': 'Yellareddypet',
};

module.exports = { VILLAGE_MANDAL_ALIAS };
