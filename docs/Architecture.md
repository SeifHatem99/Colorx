# Architecture

## Overview

The portal is intentionally split into a local UI and a Google Apps Script middleware layer.

## Layers

### 1. Local Web Application

- Renders the enterprise shell
- Manages UI state, settings, cache, and notifications
- Never stores real credentials in source code

### 2. Google Apps Script Web App API

- Validates access tokens
- Serves read/write operations
- Enforces the allowed actions whitelist

### 3. Google Sheets Database

- Stores the operational tabs
- Acts as the shared business data source

## Local modules

- `scripts/app.js` - bootstrap and UI wiring
- `scripts/storage.js` - local storage, cache, queue, and settings
- `scripts/api-client.js` - Apps Script client and mock mode
- `scripts/google-sync.js` - sync state, cache refresh, and connection testing
- `scripts/notifications.js` - toast notifications
- `scripts/repositories/OrderRepository.js` - grouped order persistence and fallback mock seed
- `scripts/services/OrderService.js` - live order sync, queue processing, and conflict handling

## Sprint 4 order sync model

- One grouped order object in the local repository
- One sheet row per order line in Google Sheets
- `Order#` groups order lines in the business-facing Orders tab
- `Order Metadata` stores internal `Record ID`, version, archive state, and retry metadata
- `Version` protects against concurrent edits
- `Last Request ID` supports idempotent retries
- Offline queue records are stored in localStorage and retried sequentially

## Security

- Token-based request validation
- Whitelisted actions only
- No direct sheet name input from the client
- Sensitive values kept out of committed frontend code

## Roadmap fit

- Sprint 2: integration foundation
- Sprint 3+: operational Orders workflow
- Later sprints: analytics, lookups, automation, and richer sync logic
