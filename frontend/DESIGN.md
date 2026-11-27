# Odisha Scheme Finder design

Help people in Odisha find government schemes, understand who can apply, and reach the official source for each scheme. Use plain language and show the applicable policy year next to evidence. Keep shared copy applicable across education, agriculture, and social welfare. Name a specific scheme or portal when a tool has limited coverage.

## Visual direction

- Use forest green and warm ivory in light mode, with deep green surfaces and mint accents in dark mode. Follow the device preference until the user chooses a theme.
- Use a geometric weave over a sage and warm-gold background. The dark theme uses an evergreen backdrop with the same pattern. Keep the pattern outside solid content surfaces.
- Use the Odisha village artwork as a decorative hero background with a dark overlay behind the heading. Keep the search, navigation, and results on solid surfaces.
- Use a thin geometric accent over the hero image and mint accents for active controls. Keep motion brief and honor reduced-motion preferences.
- Use system sans-serif for controls and body text and a restrained serif for the page headline.
- Keep the working area centered and the form readable on narrow screens. Stack or wrap navigation and filters where space runs out.
- Use the shared color and spacing values in `app/globals.css`. Use icons alongside visible action labels.

## Screens

- **Explore Odisha** opens with a compact illustrated heading, a quick search that submits a question-only search, and the 30-district map. Start with no district selected. Use fine boundaries, amber for the selected district, and an equivalent searchable list. Present district-specific coverage separately from the statewide catalog.
- **Discover schemes** combines the question and profile in one form. Support question-only, profile-only, and combined searches. Offer optional browser dictation in English (India) and let people review the transcript before submitting. Identify meaning-based and keyword retrieval, show policy titles and versions in citations, and put application windows in their own result panel.
- **Search progress and results** report stages from the server, including keyword fallback. Lead with the answer and expandable sources, followed by relevant scheme cards. Show the input type, retrieval mode, passage count, and answer mode in **How this search worked**. Keep the full catalog in **Find a scheme**.
- **Find a scheme** searches titles, categories, and summaries. Cards show the name, category, summary, and official links. Keep links to the broader government directories available.
- **Application status** shows the status, academic year, application type, dates when available, and the official notice. Keep **Unverified** distinct from **Closed**.
- **Profile matching** keeps residency and household fields visible. Require age, gender, and social category in the household section. Require at least one profile group, with **Other** available. Offer a way to decline disclosure on sensitive dropdowns. Only age is sent from the household section. Put support topics in an optional multi-select dropdown and keep optional education and pension questions in collapsible sections. Keep entered values when a section is collapsed and reveal invalid fields when someone submits. Income and marks accept a range or an exact number.

## Components and behavior

Reuse Button, Textarea, Card, and Alert from `components/ui`. The component structure follows [shadcn/ui](https://ui.shadcn.com/docs/components), with project styles in plain CSS. Use the [GOV.UK Design System](https://design-system.service.gov.uk/) as a reference for readable form labels, validation, and service results.

Provide visible focus and announce loading, errors, and new results. Use text for statuses and keep official links available alongside the relevant result. Check the layout with a narrow viewport, keyboard-only input, and long scheme names or citations.
