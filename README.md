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

Set `GROQ_API_KEY` in `backend/.env` or in the backend terminal before starting FastAPI. FastAPI loads the file at startup, and values already set in the terminal take precedence. Restart FastAPI after editing the file. The default model is `openai/gpt-oss-20b`. Set `GROQ_MODEL` to override it with a model that supports JSON mode.

In **Search**, the backend retrieves policy evidence before sending selected passages to Groq for answer generation. Groq is optional. Age, income, and marks are summarized as ranges. The optional gender and social category fields feed retrieval and ranking and are omitted from the profile summary sent to Groq.

The starter catalog covers education, agriculture, women and families, social welfare, health, housing, food, and worker support. For more listings, consult [myScheme’s Odisha directory](https://www.myscheme.gov.in/search/state/Odisha) or the [Odisha government department directory](https://odisha.gov.in/en/government/department-list).

## Import policies into SQLite

Run these commands from the repository root with the backend virtual environment active. The backend seeds `backend/schemes.sqlite3` from `backend/policies.json` on first use. Set `ODISHA_DB` before startup to use another path.

```powershell
python -m backend.policy_cli import backend/policy_sources.json --download
python -m backend.policy_cli benchmark backend/retrieval_questions.json --compare-chunks
```

The manifest includes state, joint, and central sources. It records the scheme ID, official HTTPS URL, document version and type, local filename, and catalog metadata for new schemes. Local files are reused on repeat runs. To import a manually downloaded PDF or HTML page, place it at the manifest path and run the importer without `--download`. For a revised document, add a new entry with its own filename and version. Import status is recorded in SQLite. A failed source is reported individually and the command exits nonzero after processing the other entries. Scanned pages require OCR or a reviewed text-readable source.

SQLite retains policy revisions, extracted pages, and chunks for fixed, paragraph, and section strategies. PDF citations carry page numbers. The benchmark reports the curated baseline separately and includes label coverage, hit rankings, chunk sizes, and latency. A missing source or a chunk boundary that splits a reference span lowers label coverage.

## Enable Qdrant hybrid search

Run the Qdrant 1.20 service and install the optional local embedding dependencies. The first indexing run downloads the pinned multilingual E5 model. For offline use, set `ODISHA_E5_PATH` to a local copy of the same revision. Inputs that exceed the model's token limit are embedded in smaller windows and combined into one vector per chunk.

Install the dependencies in the same virtual environment that starts FastAPI. Qdrant must be running separately to serve the persisted vectors. A model downloaded into `backend/source-downloads/e5` is detected automatically.

```powershell
docker compose up -d qdrant
python -m pip install -r backend/requirements-search.txt
$env:ODISHA_CHUNK_STRATEGY = "section"
python -m backend.policy_cli index
python -m backend.policy_cli benchmark backend/retrieval_questions.json --modes sqlite bm25 dense hybrid
$env:ODISHA_SEARCH_MODE = "hybrid"
python -m uvicorn backend.main:app
```

The Compose service uses localhost. Set `QDRANT_URL` and optionally `QDRANT_API_KEY` to connect to another Qdrant 1.20+ instance. The default `auto` mode selects hybrid when an index has been built and starts with SQLite BM25 on a fresh database. Set `ODISHA_SEARCH_MODE` to `sqlite`, `bm25`, `dense`, or `hybrid` to override it. Hybrid fuses independent lexical and dense candidate lists using RRF. SQLite stores the source text and hydrates the citations. If the vector index is unavailable or out of sync after an import, requests fall back to SQLite. Rebuild the index after importing sources. Each successful build publishes a new collection for that chunk strategy. Older collections can be retired after checking that the active build works.

If you built the index with the native Windows executable in `backend/source-downloads/qdrant-local`, reopen that same storage directory in a separate PowerShell terminal.

```powershell
Set-Location backend/source-downloads/qdrant-local
$env:QDRANT__SERVICE__HOST = "127.0.0.1"
$env:QDRANT__TELEMETRY_DISABLED = "true"
$env:QDRANT__STORAGE__STORAGE_PATH = Join-Path (Get-Location).Path "storage"
.\qdrant.exe
```

`POST /questions`, `POST /discover`, and the streaming discovery endpoint accept optional evidence filters for `scheme_id`, `jurisdiction` (`state`, `central`, or `joint`), and `version`. Responses report the search mode used.

## Search for schemes

Enter a scheme name or question, select a district, or open **Refine my details** in the chat to see optional topics. Answer as many prompts as you want, then select **Search with these details**. A district selection adds location context and results may include statewide schemes. Chosen support topics take priority in profile matching, and demographic selections can promote schemes for the selected groups. Students can give parental income and qualifying marks as ranges or exact figures. The checker evaluates selected UG Merit criteria from AY 2022–23. Use **Browse all schemes** for the full catalog.

Choose **Ask a follow-up** to use recent questions and the previous result's scheme names as context. Open **Earlier messages** to review prior replies and citations. The browser keeps up to three earlier turns for the current conversation.

## Explore Odisha

The Search tab has a compact map and dropdown for all 30 districts. Select a district with either control to add location context and reveal its official portal and any catalogued local resources. See the [district data attribution](frontend/data/odisha-districts.LICENSE.md) for the map sources and license.

## Policy sections and application status

Retrieval ranks the active chunk strategy and the original curated passages. The UG Merit checker continues to cite the curated evidence associated with its historical rules.

The **Check application status** button on e-Medhabruti UG Merit and Gopabandhu cards opens the notice checker. Select fresh or renewal applications. The checker looks for explicit student submission dates in the first two pages of the Higher Education Department's public notice archive and the first ten pages of matching text-readable PDFs. It uses India time and defaults to the academic year beginning in July. Ambiguous notices, inaccessible documents, and results without explicit dates return **unverified**. The response includes the official source and the time the check ran.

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

## Browse all schemes

Use **Browse all schemes** to search by name, category, or benefit. For example, type `maintenance` to find support described in the Sudakshya summary. Choose **All categories** to search across the catalog.

Each card displays a benefit summary, an official guideline, and the official application portal when available. Only e-Medhabruti UG Merit and Gopabandhu offer **Check application status**. Their buttons open the status form with the scheme selected.

To add another scheme, add its source and scheme metadata to the manifest and import it. The catalog uses the category, benefit summary (`description`), guideline URL, and optional `application_url`. Set `profile_groups` to the applicable Quick check group or support IDs to surface relevant results.
