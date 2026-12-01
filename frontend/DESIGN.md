# Odisha Scheme Finder design

Help people in Odisha find government schemes, understand who can apply, and reach the official source for each scheme. Use plain language and show the applicable policy year next to evidence. Keep shared copy applicable across education, agriculture, and social welfare. Name a specific scheme or portal when a tool has limited coverage.

## Visual direction

- Use cool white surfaces and violet controls in light mode. Use deep indigo surfaces and lavender controls in dark mode. Follow the device preference until the user chooses a theme.
- Use a quiet grid and cyan and violet gradients behind solid content surfaces.
- Give assistant messages an accent border and an icon for searching, drafting, or checking notices. Keep motion brief and honor reduced-motion preferences.
- Use system sans-serif for controls and body text and a restrained serif for the page headline.
- Keep the working area centered and the form readable on narrow screens. Stack or wrap navigation and filters where space runs out.
- Use the shared color and spacing values in `app/globals.css`. Use icons alongside visible action labels.

## Screens

- **Search** is the homepage. Put voice input and the submit action inside one composer. Offer example questions that fill the input and let people review the text before submitting. Keep the optional district dropdown visible and expand the compact map on request. Synchronize both controls and highlight the selected district.
- **Results** scroll to the latest chat turn when a search begins. Announce progress, reveal the validated AI reply, then show up to five matching scheme cards. Honor reduced-motion preferences. Keep official citation links visible and make policy excerpts, match explanations, diagnostics, and earlier messages expandable. **Ask a follow-up** uses recent questions and scheme names as search context.
- **Browse all schemes** searches titles, categories, and summaries. Cards show the name, category, summary, and official links.
- **Application status** opens from the two supported scholarship cards and shows the academic year, application type, dates when available, and the official notice. Keep **Unverified** distinct from **Closed**.
- **Refine my details** is a pill-shaped action inside the chat. Click it to expand the topic bubbles inline below the answer. Keep those bubbles visible while the selected topic's choices open below them. Save and highlight each choice as soon as it is selected.

## Components and behavior

Reuse Button, Textarea, Card, and Alert from `components/ui`. Chat uses the adapted shadcn/ui Message and Bubble components and assistant-ui's external-store runtime. Base UI handles the inline refinement disclosure. Motion handles reply and card reveals. Use the [GOV.UK Design System](https://design-system.service.gov.uk/) as a reference for readable form labels, validation, and service results.

Provide visible focus and announce loading, errors, and new results. Use text for statuses and keep official links available alongside the relevant result. Check the layout with a narrow viewport, keyboard-only input, and long scheme names or citations.

Use [Frontend Design](https://github.com/anthropics/skills/tree/main/skills/frontend-design) to keep the visual hierarchy focused on scheme discovery. Use [Web Design Guidelines](https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design-guidelines) to review form labels, inline errors, focus, and motion. Keep district context visible on the submitted question. A failed search keeps its question and selections available for retry.
