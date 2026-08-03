# Sprint 3 Report

## Architecture Decisions

- Kept the existing Clorox shell intact and added the Orders module as a feature boundary instead of folding business logic into `scripts/app.js`.
- Split responsibilities into:
  - repositories for data access
  - services for validation and business rules
  - UI modules for rendering and interaction
- Used local mock repositories so the Orders module is functional without live Google Sheets writes.

## Reference Workbook Findings

- Workbook: `Open Orders Tracking Sheet - 28.01.2026.xlsx`
- Sheets:
  - `Sheet1` = order log
  - `Sheet2` = lookup-style material table
  - `Sheet3` = material master source
- Key relationships:
  - `Sheet1.Material Code` maps to `Sheet3.ID`
  - `Sheet1.Manufacture description` maps to `Sheet3.Item Name`
  - `Sheet3.Item Group` is the cleanest grouping dimension
- Quality issues:
  - `Sheet2` has a duplicate `Code` header
  - `Sheet2` also contains duplicate code values
  - Some order dates are Excel serials and some are formatted text dates
  - Some order lines omit ETA/ATA values

## Files Created

- `docs/Reference-Analysis.md`
- `scripts/data/reference-orders-data.js`
- `scripts/repositories/MaterialRepository.js`
- `scripts/repositories/OrderRepository.js`
- `scripts/services/ValidationService.js`
- `scripts/services/MaterialService.js`
- `scripts/services/OrderService.js`
- `scripts/ui/Autocomplete.js`
- `scripts/ui/OrderTable.js`
- `scripts/ui/OrderForm.js`
- `scripts/ui/OrdersView.js`

## Files Modified

- `scripts/app.js`
- `styles/app.css`
- `index.html` not structurally changed in this pass, but remains the host for the Orders module container

## What Works

- Orders table with:
  - search
  - sorting
  - pagination
  - sticky header
  - status badges
  - empty state
- Create Order view
- Material autocomplete with keyboard and mouse selection
- Autofill from reference material data
- Multiple line items
- Inline validation
- Mock procurement data seeded from the reference workbook

## Known Limitations

- Live Google Sheets writes are intentionally not implemented.
- The autocomplete and form are local/mock only for Sprint 3.
- The Orders module uses a representative fixture derived from the reference workbook rather than importing the full spreadsheet directly into the app runtime.

## Next Sprint Recommendations

- Add live read/write adapters for Google Sheets once the API contract is approved.
- Expand order details/edit workflows with persistence and record history.
- Add richer row virtualization if the order dataset grows significantly.
