# Google Apps Script Web App

This folder contains the Google Apps Script backend scaffold for the Clorox Procurement Portal.

## Purpose

- Validate access tokens
- Serve sheet metadata and headers
- Provide a secure web app API for the local portal
- Create, update, archive, restore, and delete grouped procurement orders
- Validate workbook structure and initialize missing tabs safely
- Keep spreadsheet credentials out of the frontend

## Files

- `Code.gs` - server-side API entry point
- `appsscript.json` - manifest for the web app

## Deployment Summary

1. Open the target Google Sheet.
2. Open Apps Script.
3. Paste `Code.gs`.
4. Set Script Properties:
   - `ACCESS_TOKEN`
   - `SPREADSHEET_ID`
5. Deploy as a Web App.
6. Copy the Web App URL into the portal Settings page.

## Order sheet model

- `Orders` stores one row per order line using the 15 business-facing columns only.
- `Order#` groups all rows that belong to one order.
- `Order Metadata` stores `Internal Record ID`, version, archive state, and retry metadata.
- `Version` enforces optimistic concurrency.
- `Last Request ID` supports idempotent retries.
- `Audit Log` stores order lifecycle events and sync metadata.

## Security Note

This is an internal prototyping foundation. Before production rollout, the company should review identity, access, and audit controls.
