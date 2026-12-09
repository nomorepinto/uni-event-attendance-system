<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Landing Page & Event Details

- The landing pages (e.g. `src/components/ConcertLanding.tsx`) are the showcase for event details — event name, date/time, location, description, and branding are presented there.
- Any edits to how event details are presented on the landing pages must stay isolated to the landing page components. Do not change shared event data models, stores (`src/store/`), API routes (`src/app/api/`), or other pages/components as a side effect of landing-page presentation work.
- If a landing-page change genuinely requires a data or API change, call it out separately instead of bundling it into the edit.
