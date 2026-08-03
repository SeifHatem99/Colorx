# Material Master Import Report

- Workbook: `Open Orders Tracking Sheet - 28.01.2026.xlsx`
- Matched manufacture description header: `Manufacture description`
- Matched material code header: `Material Code`
- Matched supplier description header: `Supplier Description`
- Matched supplier name header: `Supplier Name`
- Matched unit header: `Unit`
- Sheet2 source rows: `322`
- Sheet3 source rows: `0`
- Output records: `322`
- Exact duplicates removed: `0`
- Conflicting duplicate-code mappings preserved: `24`
- Joined Sheet2+Sheet3 records: `0`
- Sheet2-only records: `322`
- Sheet3-only records: `0`

## Data Quality Findings

- Blank manufacture names in Sheet2: `0`
- Blank supplier names in Sheet2: `0`
- Duplicate codes with conflicting values preserved: `RAW-10-13, RAW-10-10, RAW-10-09, RAW-20-08, RAW-20-03, RAW-20-04, RAW-20-02, LAB-60-01, LAB-60-02, LAB-60-03, , PE-20-14, PE-20-13, LAB-40-01, LAB-40-06, LAB-40-07, LAB-40-12, CAS-10-03, CAS-10-32, CAS-10-33, CAS-20-68, CAS-20-73, GEN-110-19, GEN-110-18`
- Sheet2 contains a duplicate `Code` header in the source workbook.
- `category` is unavailable in the workbook and remains blank.
- `active` is not provided by the workbook and is treated as `true` for imported records.

## Import Notes

- Sheet2 is the primary manufacture/code/supplier mapping source.
- Sheet3 is joined on `Sheet2 Code = Sheet3 ID` for item name and item group enrichment.
- Exact duplicate rows may be collapsed; conflicting mappings are preserved as separate selectable records.
