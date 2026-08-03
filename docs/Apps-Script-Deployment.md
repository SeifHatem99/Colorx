# Apps Script Deployment Guide

## Recommended deployment settings

- Execute as: `User deploying the web app`
- Access: `Anyone` for internal prototyping, or the organization-approved access policy

## Script Properties

Set these properties before deployment:

- `ACCESS_TOKEN`
- `SPREADSHEET_ID`

## API contract

- `GET?action=health`
- `GET?action=getWorkbookInfo`
- `GET?action=getOrder`
- `GET?action=getSheetHeaders`
- `GET?action=getSettings`
- `GET?action=getReferenceLists`
- `GET?action=getMaterialMaster`
- `GET?action=getOrders`
- `GET?action=connectionCheck`
- `POST` with JSON body for create, update, status, archive, restore, delete, audit, setup, and test actions

## Workbook helpers

- `setupWorkbook()`
- `validateWorkbookStructure()`

## Orders contract

- One Google Sheets row per order line
- `Orders` now uses only the 15 business-facing columns
- `Order Metadata` stores internal record IDs, version numbers, archive state, and retry metadata
- `Order#` groups all rows that belong to the same order
- `Version` increments on every successful write
- `Last Request ID` prevents duplicate create/update writes during retries

## Security guidance

This foundation validates a shared token and a whitelist of supported actions. A stronger identity layer may be required before production rollout.
