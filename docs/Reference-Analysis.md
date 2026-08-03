# Reference Analysis

Source workbook:
- `references/Open Orders Tracking Sheet - 28.01.2026.xlsx`

## Workbook Metadata

- Workbook name: `Open Orders Tracking Sheet - 28.01.2026.xlsx`
- Sheets detected:
  - `Sheet1`
  - `Sheet2`
  - `Sheet3`

## Sheet 1: Orders log

Observed headers:
- `Order#`
- `Issuing date`
- `Supplier Name`
- `Material Code`
- `Manufacture description`
- `Supplier Description`
- `Quantity`
- `Unit`
- `Delivery Term`
- `RDD`
- `Status`
- `ETS / ETD`
- `ETA`
- `ATA`
- `Arrived at warehouse`

Data observations:
- 626 non-empty data rows were present beneath the header.
- The sheet behaves like the historical procurement order line log.
- Many orders are multi-line: the same order number repeats across multiple material lines.
- Status values observed include `Arrived`, `PO Confirmed`, `Under Clearance`, `Shipped`, and `Cancelled`.
- Date cells are mixed between Excel serial dates and formatted text dates, so date normalization is required before import.

## Sheet 2: Lookup-style material table

Observed headers:
- `Type`
- `Code`
- `Manufacture Name`
- `Supplier Name`
- `Code`

Data observations:
- 337 non-empty data rows were present beneath the header.
- The header row contains a duplicate `Code` column.
- The sheet contains a material/type lookup structure, but the duplicated field makes it unsuitable as-is for a clean master table.
- Several code values overlap with Sheet3 material IDs.

## Sheet 3: Material master source

Observed headers:
- `ID`
- `Item Name`
- `Item Group`

Data observations:
- 611 non-empty data rows were present beneath the header.
- This is the cleanest source for the material master cache.
- It provides the best key for autocomplete and item-group classification.

## Lookup Relationships

- `Sheet1.Material Code` maps to `Sheet3.ID`
- `Sheet1.Manufacture description` maps to `Sheet3.Item Name`
- `Sheet1.Supplier Description` is often a short-code or alternate description, not always a stable key
- `Sheet1.Supplier Name` maps to supplier text in both order logs and the material references
- `Sheet3.Item Group` is the strongest reference for future category/filtering logic

## Duplicate and Quality Issues

- Duplicate header:
  - `Sheet2` contains `Code` twice.
- Duplicate lookup values:
  - `Sheet2` has repeated `Code` values such as `CAS-10-32`, `CAS-10-33`, `RAW-20-03`, `GEN-110-19`, and `GEN-110-18`.
- Mixed date formats:
  - Some dates are Excel serials.
  - Some dates are text like `14/2/2025`.
  - Some rows contain both styles in adjacent columns.
- Missing values:
  - Some order lines omit ETA/ATA values.
  - Many rows omit `Arrived at warehouse`.

## Column Relationships for Sprint 3

- Orders table should key on `Order Number`.
- The form should treat `Manufacture description` as the primary autocomplete field.
- Selecting a material should auto-fill:
  - `Material Code`
  - `Supplier Description`
  - `Supplier Name`
  - `Unit`
  - `Item Group`
  - `Category`

## Implementation Notes

- The reference workbook is best used as a mock-data source and future import baseline.
- No changes were made to the Excel file.
- Sprint 3 should use a local repository abstraction so the data source can later switch from mock data to Google Sheets without rewriting the UI.
