# Tracker

- Issues on `demian0311/squelch`, state in the **Status** field of user project 1 (https://github.com/users/demian0311/projects/1, public, linked to the repo, view 1 = Board layout).
  - Columns copy diagrammo's: Triage · Your turn · Ready for agent · In progress · Awaiting release · Done.
  - New issue → `gh project item-add 1 --owner demian0311 --url <issue>` then set Status (field `PVTSSF_lAHNVbHOAb5mlc4bZgwo`, project `PVT_kwHNVbHOAb5mlQ`; option ids: `gh project field-list 1 --owner demian0311 --format json`).
  - No built-in workflow moves closed rows to Done: set it when closing. Board created 2026-12-12.
