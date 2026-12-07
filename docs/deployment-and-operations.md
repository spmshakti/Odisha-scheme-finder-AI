# Deployment and developer reference

Start with the [architecture and local setup](../README.md). Run commands from the repository root unless a step specifies a different directory.

## Environment variables

Copy [backend/.env.example](../backend/.env.example) to `backend/.env` if you want to enable additional services locally. The backend reads it on startup. Keep actual credentials in that ignored file or the hosting provider's environment settings.

| Variable | Where it is used | What it enables |
| --- | --- | --- |
| `TAVILY_API_KEY` | Backend | Live web search through Tavily MCP. Without a key, catalog search continues. |
| `GROQ_API_KEY` | Backend | AI summaries. Without a key, the app shows excerpts and links. |
| `QDRANT_URL`, `QDRANT_API_KEY` | Backend | Hosted Qdrant endpoint and read credential. Local Qdrant defaults to port 6333 and does not require a key. SQLite handles policy search if Qdrant is unavailable. |
| `ODISHA_SEARCH_MODE`, `ODISHA_QDRANT_SEED_INDEX` | Backend | Use `bm25` or `hybrid` with `1` for the corresponding hosted seed index. Local hybrid search uses the existing index command. |
| `BACKEND_URL` | Next.js build environment | Public FastAPI origin for the `/api` rewrite. Defaults to local FastAPI. |

## Deploy the public demo

GitHub stores the source and runs CI/CD. Vercel serves the public Next.js URL, Render runs FastAPI, and Qdrant Cloud stores the policy index. Visitors can browse and search without creating API accounts. The deployed backend uses the checked-in seed catalog. Render Free can take about a minute to wake up. A dormant free Qdrant cluster can require reactivation and republishing the index.

1. Create a Qdrant Cloud cluster that supports Qdrant 1.20 or newer. Use a read-only database key for Render and a separate database key with write access for the production indexing job.
2. In Render, create a Blueprint connected to this GitHub repository using [render.yaml](../render.yaml). Enter the cluster URL and read-only key, the Tavily and Groq API keys, and `ODISHA_SEARCH_MODE=bm25` for the free configuration. Note the Render service ID and HTTPS origin. The Blueprint disables Render's independent auto-deploy trigger.
3. Create a Vercel Next.js project with root directory `frontend` and Node.js 22. Set the production `BACKEND_URL` to the Render HTTPS origin. The project's Vercel config disables Git-triggered deployments. Note the Vercel organization ID, project ID, and production origin.
4. In GitHub, add the repository variable `PRODUCTION_ENABLED=true` after all three services are configured. Create a `production` environment and enter its variables and secrets:

   | Kind | Names |
   | --- | --- |
   | Variables | `QDRANT_URL`, `RENDER_SERVICE_ID`, `RENDER_URL`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `VERCEL_URL` |
   | Secrets | `QDRANT_INDEX_API_KEY`, `RENDER_API_KEY`, `VERCEL_TOKEN` |

   Use full HTTPS origins for the three URL variables. Keep Tavily and Groq credentials in Render only.

5. Run **CI and production deployment** from GitHub Actions on `main`. Subsequent passing pushes to `main` publish or reuse the matching Qdrant index, deploy the tested commit to Render, and deploy Next.js to the same production Vercel URL. Pull requests run checks without production credentials. The pipeline checks Qdrant retrieval and the frontend's search stream. To verify the optional provider features for a first release, run `python scripts/smoke_demo.py <vercel-origin> --frontend --require-providers`.

GitHub Actions publishes the production index from the checked-in catalog using `index-seed-bm25` or `index-seed-hybrid`. The backend resolves the collection by catalog content and, for hybrid, the hosted model name. Render restarts reuse that collection. Locally imported documents affect local results and are outside the production seed catalog.

### Enable hybrid search in production

In the Qdrant Cloud console, enable [Cloud Inference](https://qdrant.tech/documentation/cloud/inference/) on the cluster and check that `intfloat/multilingual-e5-small` is available. This model is available on the free tier. Set the GitHub production environment variable `PRODUCTION_SEARCH_MODE=hybrid` and set `ODISHA_SEARCH_MODE=hybrid` on the Render API service. Keep `ODISHA_QDRANT_SEED_INDEX=1` and use the same Qdrant cluster and chunk strategy in both environments.

Run the production workflow. It sends the seed passages to Qdrant for embedding and publishes the hybrid index before requesting the Render deploy. Render sends questions to Qdrant, which embeds them using the same hosted model and combines the vector and keyword rankings. Render Free runs the API without loading the model. The Render and Vercel deployment checks require a response reporting `hybrid`.

## Refresh official scheme listings

The refresh reads the scheme directories published by the Odisha Skill Development and Social Security departments. It adds new titles and their official links to `backend/catalog_updates.json` and updates recognized entries when their title or link changes. If a directory fails, the last saved listings for that directory remain in the catalog. These entries are directory listings. Eligibility, application dates, and benefit amounts should be read from the linked official source.

For a local refresh, run `python -m backend.catalog_refresh` from the repository root. The backend loads the snapshot into SQLite on its next catalog or search request. Rebuild the local hybrid index with `python -m backend.policy_cli index` after the snapshot changes.

For automatic refreshes on `main`, set the repository variable `CATALOG_REFRESH_ENABLED=true`. The **Refresh scheme catalog** workflow checks every six hours and commits the snapshot when it changes. The workflow requires permission to push that generated file to `main`. Its GitHub token dispatches the existing release workflow, which publishes the matching Qdrant collection before deploying the updated API. Keep `PRODUCTION_ENABLED=true` for automatic releases.

To let site visits request an overdue check, set `ODISHA_CATALOG_REFRESH_TOKEN` in Render to a fine-grained credential with Actions write access scoped to this repository. Set `ODISHA_CATALOG_REPOSITORY` for a fork. The browser requests a check on page open, and FastAPI schedules it in the background. A recent or running refresh satisfies the request. The site continues to serve its current catalog while the release is in progress.

## Enable live web search with Tavily MCP

Set `TAVILY_API_KEY` in `backend/.env` or in the backend terminal and restart FastAPI. The backend connects to [Tavily's hosted MCP server](https://github.com/tavily-ai/tavily-mcp) over Streamable HTTP. Keep the key on the server.

Each submitted text question runs live web search alongside catalog retrieval. Tavily receives the question and, when available, the selected district and recent scheme names. Structured profile fields stay out of the web query. The catalog still supplies scheme matches and accepts the API's evidence filters. The app can show linked web excerpts without Groq. When Groq is configured, it can use both web and catalog evidence for cited answers. If Tavily is unavailable, search falls back to the catalog.

## Register another MCP server

Add an entry inside `mcpServers` in [backend/mcp_servers.json](../backend/mcp_servers.json). Use the server's Streamable HTTP URL or its local stdio launch command.

```json
"my-remote": {"url": "https://example.com/mcp", "bearer_token_env": "MY_MCP_TOKEN"},
"my-local": {"command": "python", "args": ["-m", "your_server"], "env": ["MY_LOCAL_TOKEN"]}
```

Keep credentials in `backend/.env`. Omit `bearer_token_env` for an unauthenticated HTTP server and `env` when a local tool needs no additional environment variables. Local commands run from the project root. Restart FastAPI after editing the config.

With the backend virtual environment active, run `python -m backend.mcp_client my-remote` to list the server's tools. From async backend code, import `call_tool` from `backend.mcp_client` and use `await call_tool("my-remote", "tool_name", {"query": "..."})`. The config registers the connection. A search, extraction, or other app workflow still decides when to call the tool and how to use its output.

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

## Local Qdrant options

Follow the [manual Qdrant setup](../README.md#3-start-qdrant-and-build-the-hybrid-index) before benchmarking. For offline embedding, set `ODISHA_E5_PATH` to a local copy of the pinned E5 model revision. A model downloaded into `backend/source-downloads/e5` is detected automatically. Inputs that exceed the model’s token limit are embedded in smaller windows and combined into one vector per chunk.

```powershell
.\backend\.venv-local\Scripts\python.exe -m backend.policy_cli benchmark backend/retrieval_questions.json --modes sqlite bm25 dense hybrid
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

The Search tab has a compact map and dropdown for all 30 districts. Select a district with either control to add location context and reveal its official portal and any catalogued local resources. See the [district data attribution](../frontend/data/odisha-districts.LICENSE.md) for the map sources and license.

## Policy sections

Retrieval ranks the active chunk strategy and the original curated passages. The UG Merit checker continues to cite the curated evidence associated with its historical rules.

## Browse all schemes

Use **Browse all schemes** to search by name, category, or benefit. For example, type `maintenance` to find support described in the Sudakshya summary. Choose **All categories** to search across the catalog.

Each card displays a benefit summary, an official guideline, and the official application portal when available.

To add another scheme, add its source and scheme metadata to the manifest and import it. The catalog uses the category, benefit summary (`description`), guideline URL, and optional `application_url`. Set `profile_groups` to the applicable Quick check group or support IDs to surface relevant results.
