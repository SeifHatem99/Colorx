# Clorox Procurement Portal

Enterprise foundation for the **Procurement Orders Tracker** module.

## Sprint Coverage

- Sprint 0: branding analysis, design system, and architecture foundation
- Sprint 1: static enterprise shell, responsive layout, placeholder views, and local launch tooling

## Branding

The UI palette is derived directly from the official Clorox logo in `assets/Clorox_1200x1200.svg`.

Extracted brand colors:

- Primary: `#0135a3`
- Secondary: `#e0201d`
- Accent: `#f7cb03`
- Supporting blue: `#016dc6`
- White: `#ffffff`

## Structure

- `assets/` logo and brand files
- `styles/` design system and application styling
- `scripts/` application logic and local server
- `config/` app metadata
- `components/` reserved for future reusable UI components
- `views/` reserved for future page modules

## Launch

Use the platform-specific launcher:

- macOS: `./launch.command`
- Windows: `launch.bat`

The application starts a local HTTP server and opens the browser automatically.

## Notes

- No procurement logic is implemented yet.
- No Google Sheets integration is included yet.
- The foundation is intentionally modular for future sprints.
