# Google Sheets Setup Guide

Follow these steps exactly to connect the Clorox Procurement Portal to Google Sheets.

## 1) Create the Google Sheet

1. Sign in to Google Drive.
2. Create a new Google Sheet named `Clorox Procurement Orders Tracker`.
3. Keep the sheet private to the intended workspace users.

## 2) Create the required tabs

Create these tabs with the exact names:

- `Orders`
- `Order Metadata`
- `Material Master`
- `Reference Lists`
- `Audit Log`
- `Settings`

## 3) Add the headers

Paste the following headers in row 1 of each tab.

### Orders

`Order#, Issuing date, Supplier Name, Material Code, Manufacture description, Supplier Description, Quantity, Unit, Delivery Term, RDD, Status, ETS / ETD, ETA, ATA, Arrived at warehouse`

### Order Metadata

`Order#, Internal Record ID, Version, Is Archived, Created At, Updated At, Created By, Updated By, Last Request ID`

### Material Master

`Material Code, Manufacture Description, Supplier Description, Supplier Name, Unit, Item Group, Category, Active, Last Updated`

### Reference Lists

`List Type, Value, Display Order, Active`

### Audit Log

`Audit ID, Timestamp, User, Action, Entity Type, Entity ID, Order Number, Previous Value, New Value, Source, Request ID`

### Settings

`Setting Key, Setting Value, Description, Updated At`

## 4) Open Apps Script

1. In the Google Sheet, select `Extensions`.
2. Choose `Apps Script`.

## 5) Add the script

1. Replace the default code with the contents of `google-apps-script/Code.gs`.
2. Save the project.

## 6) Configure Script Properties

1. In Apps Script, open `Project Settings`.
2. Under `Script Properties`, add:
   - `ACCESS_TOKEN`
   - `SPREADSHEET_ID`
3. Use a strong internal token value.
4. Do not paste the real token into frontend code.
5. Keep both values only in Apps Script Script Properties.

## 7) Deploy as a Web App

1. Click `Deploy`.
2. Select `New deployment`.
3. Choose `Web app`.
4. Select `Execute as: User deploying the web app`.
5. Select `Who has access: Anyone` for prototyping, or the company-approved restricted setting if available in your environment.
6. Deploy and authorize the script.

## 8) Copy the Web App URL

1. After deployment, copy the `/exec` URL.
2. Store it in the portal Settings page under `Apps Script Web App URL`.

## 9) Test the connection

1. Open the portal.
2. Go to `Settings`.
3. Enable `Mock Mode` for first-time UI validation, or turn it off for the live sheet.
4. Click `Test Connection`.
5. Confirm the connection badge, spreadsheet name, and tab validation results update.
6. The portal sends `GET` requests with the token in the query string and `POST` requests as `text/plain;charset=utf-8` JSON bodies so Apps Script can receive them without CORS preflight.

## Workbook helpers

- `setupWorkbook()` creates missing tabs, adds missing headers, and freezes the first row.
- `validateWorkbookStructure()` reports workbook name, spreadsheet ID, missing tabs, and detected headers.
- `migrateOrdersToBusinessColumns()` backs up the current sheet, rewrites `Orders` with the 15 business columns, and moves internal metadata into `Order Metadata`.

## 10) Troubleshooting

- `Invalid Apps Script URL`: check the URL format.
- `Unauthorized access`: verify `ACCESS_TOKEN` in Script Properties and the portal settings.
- `Spreadsheet not found`: confirm `SPREADSHEET_ID`.
- `Required sheet missing`: create the missing tab and headers.
- `Request timed out`: verify network and Apps Script availability.
- `Invalid API response`: redeploy the script and retest.

## 11) Redeploy after changes

1. Update `Code.gs`.
2. Save.
3. Create a new deployment or update the existing one.
4. Copy the new Web App URL if it changed.
5. Retest the portal connection.
