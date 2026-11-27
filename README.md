# Odisha Scholarship Finder

A FastAPI and Next.js project inspired by CivicLens. Find Odisha government schemes, ask source-linked questions, check supported scholarship application windows, or see which catalog schemes fit your profile.

## Run locally on Windows

Use a standard Windows installation of Python 3.10+ with pip and Node.js 22 or newer. From the project root in PowerShell:

```powershell
python -m venv backend/.venv-local
.\backend\.venv-local\Scripts\python.exe -m pip install -r backend/requirements.txt
.\backend\.venv-local\Scripts\python.exe -m uvicorn backend.main:app --reload
```

In a second terminal:

```powershell
cd frontend
npm.cmd ci
npm.cmd run dev
```

Open http://localhost:3000 for the application and http://127.0.0.1:8000/docs for the API. Next.js proxies requests to FastAPI. Set `BACKEND_URL` in the frontend terminal to override the default API origin.

## Enable generated answers

Set `GROQ_API_KEY` in the backend terminal before starting FastAPI. The default model is `openai/gpt-oss-20b`. Set `GROQ_MODEL` to override it with a model that supports JSON mode.

In **Discover schemes**, Groq first selects policy passages by meaning and then writes an answer from the selected evidence. The backend summarizes selected profile answers in plain language and includes that summary in the query, even when the question box is blank. Age, income, and marks are shared as ranges. The same retrieval and generation steps apply to question-only, profile-only, and combined searches. If meaning-based retrieval is unavailable, keyword search uses the available question and profile summary.

The source-linked catalog in `backend/policies.json` covers education, agriculture, women and families, social welfare, health, housing, food, and worker support. For more listings, consult [myScheme’s Odisha directory](https://www.myscheme.gov.in/search/state/Odisha) or the [Odisha government scheme directory](https://odisha.gov.in/en/schemes).

## Discover schemes

Enter a question, enable **Use my profile**, or use both. The response combines source-linked policy guidance with relevant schemes discovered through the question and optional profile. Within the profile, chosen support topics take priority over general profile groups. Students can optionally give parental income and qualifying marks as ranges or exact figures. The checker evaluates selected UG Merit criteria from AY 2022–23 and links to official guidelines for the other schemes. Use **Find a scheme** to browse the full catalog.

## Explore Odisha

The homepage shows all 30 districts. Choose a district on the map or in the searchable list to open its official portal and see any source-backed district-specific entries. The statewide catalog appears separately. See the [district data attribution](frontend/data/odisha-districts.LICENSE.md) for the map sources and license.

## Policy sections and application status

Retrieval ranks the curated policy passages individually. Passages in the same section retain separate citation IDs and share section context when the backend calls Groq.

The **Application status** tab checks the first two pages of the Higher Education Department's public notice archive for e-Medhabruti UG Merit and Gopabandhu. Select fresh or renewal applications. The checker looks for explicit student submission dates in a matching notice title or the first ten pages of a text-readable PDF. It uses India time and defaults to the academic year beginning in July. Ambiguous notices, inaccessible documents, and results without explicit dates return **unverified**. The response includes the official source and the time the check ran.

Try “What marks do I need for UG Merit, and can I apply now?” to see the policy passages and the live status in one response. Use the dedicated tab to check a specific application type.

## Use the MCP tool locally

Configure a compatible MCP client to launch the project Python interpreter with `-m backend.mcp_server` from the repository root. For clients that accept a working directory, use these server settings and adjust both paths to your checkout.

```json
{
  "command": "D:/odisha-scholarship-finder/backend/.venv-win/Scripts/python.exe",
  "args": ["-m", "backend.mcp_server"],
  "cwd": "D:/odisha-scholarship-finder"
}
```

The stdio server exposes `check_application_window` with `scheme_id` (`ug-merit` or `gopabandhu`) and optional `application_type` (`fresh` or `renewal`). The tool shares its implementation with `GET /schemes/{scheme_id}/application-window` and works without a Groq key.

## Find a scheme

Use **Find a scheme** to search by name, category, or benefit. For example, type `maintenance` to find support described in the Sudakshya summary. Choose **All categories** to search across the catalog.

Each card displays a benefit summary, an official guideline, and the official application portal when available. Only e-Medhabruti UG Merit and Gopabandhu offer **Check application status**. Their buttons open the status form with the scheme selected.

To add another scheme, add its category, benefit summary (`description`), guideline URL (`url`), optional `application_url`, and source passages to `backend/policies.json`. Set `profile_groups` to the applicable Quick check group or support IDs to surface relevant results. The category filters are generated from the catalog.
