# Seeders

Seeders run with `npm run db:seed`.

Rules:
- Seed only **reference/configuration data** that the project owner has approved
  (e.g. roles, permissions, issue categories in M3/M6).
- **Never** seed Telangana geography, MLA records, BRS leader details, phone numbers
  or user passwords here. Geography is imported from verified official sources
  through the M2 import workflow, with provenance recorded.
- M1 ships with no seeders.
