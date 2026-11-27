<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Odisha Scheme Finder UI

- Read [DESIGN.md](DESIGN.md) before changing layouts, components, or result copy.
- Reuse the components under `components/ui` and the shared tokens in `app/globals.css`.
- Preserve the FastAPI request and response contracts. Display answer provenance and application status from the values returned by the API.
- Run `npm.cmd run lint` and `npm.cmd run build` from this directory. Exercise the changed flow at phone and desktop widths, including keyboard focus and relevant result states.
