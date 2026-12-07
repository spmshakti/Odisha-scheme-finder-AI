# Odisha Scholarship Finder

A FastAPI and Next.js project to find Odisha government schemes, ask source-linked questions, or see which catalog schemes fit your profile.

## Architecture

```mermaid
flowchart TD
    Browser["Next.js website"] -->|"/api/discover/stream"| API["FastAPI"]
    API --> Catalog{"Use Qdrant for policy search?"}
    API -->|"In parallel, when enabled"| Tavily["Tavily MCP returns web excerpts"]
    Catalog -->|"Qdrant is available"| Qdrant["Qdrant returns ranked passage IDs"]
    Qdrant --> Read["FastAPI loads those passages from SQLite"]
    Catalog -->|"SQLite mode or Qdrant fails"| Keyword["Search the SQLite catalog by keyword"]
    Read --> Evidence["Combine the available passages and web excerpts"]
    Keyword --> Evidence
    Tavily --> Evidence
    Evidence -->|"Question and numbered excerpts"| Groq["Groq writes an answer with citation IDs"]
    Groq --> Result["FastAPI returns the answer and source links"]
```

**Retrieval-augmented generation (RAG).** The checked-in catalog supplies curated passages. Optional imports extract and chunk policy documents into SQLite. The hosted Qdrant index supports BM25 keyword search or hybrid search with Qdrant Cloud Inference. Hybrid search combines keyword and semantic rankings with Reciprocal Rank Fusion. FastAPI sends the retrieved excerpts to Groq and maps its citation IDs back to the original sources.

```mermaid
flowchart LR
    Qdrant["Qdrant unavailable or index stale"] --> SQLite["SQLite keyword search"]
    Tavily["Tavily unavailable or disabled"] --> Catalog["Use catalog passages"]
    Groq["Groq unavailable, disabled, or invalid reply"] --> Sources["Show available excerpts and links"]
    Empty["No supporting evidence"] --> Message["Show an insufficient-evidence message"]
    API["FastAPI unreachable"] --> Retry["Show an error and offer retry"]
```

## Run locally on Windows

### Quick start with the launcher

Install standard Windows Python 3.12 with the Python launcher (`py`) and Node.js 22. For the full stack, start Docker Desktop with Compose. From PowerShell in the repository root:

```powershell
py -3.12 --version
py -3.12 -m venv backend/.venv-local
.\backend\.venv-local\Scripts\python.exe -m pip install -r backend/requirements.txt
npm.cmd --prefix frontend ci
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\run.ps1
```

The `venv` command creates `backend/.venv-local` on your machine. If `py -3.12 --version` fails, install Windows Python 3.12 with the launcher enabled and reopen PowerShell before continuing.

Open [the local app](http://127.0.0.1:3000). The launcher starts FastAPI, Next.js, and local Qdrant. On a fresh clone, search uses SQLite until you [build the hybrid index](#3-start-qdrant-and-build-the-hybrid-index). Press Ctrl+C to stop the services the launcher started.

#### Start from a fresh clone without API keys

The app and local Qdrant require no API keys for catalog search. To also skip Docker and Qdrant, run:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\run.ps1 -SkipQdrant
```

### Add API keys for live web search and AI summaries

1. Get a [Tavily API key](https://app.tavily.com/) for live web search and a [Groq API key](https://console.groq.com/keys) for cited AI summaries. Enable either feature or both.
2. From the repository root, create `backend/.env` if it doesn’t already exist:

   ```powershell
   if (-not (Test-Path backend/.env)) {
       Copy-Item backend/.env.example backend/.env
   }
   ```

3. Open `backend/.env` and replace the placeholders for the services you want:

   ```dotenv
   TAVILY_API_KEY=your_tavily_key_here
   GROQ_API_KEY=your_groq_key_here
   ```

   Leave unused values blank. Commit only [`backend/.env.example`](backend/.env.example), which contains empty values.

4. Restart the launcher or FastAPI. Tavily MCP is already configured in [`backend/mcp_servers.json`](backend/mcp_servers.json) and runs remotely. Both features also work with `-SkipQdrant`.
5. Open [the local app](http://127.0.0.1:3000) and ask **“What scholarships are available for diploma students in Odisha?”** Look for **Searching the live web** if Tavily is enabled and **AI-assisted answer** if Groq generates a summary. Without keys, catalog search and source links still work.

### Run the services manually

Install the dependencies from the quick start above. Open a separate PowerShell terminal at the repository root for each step. If the launcher is running, stop it first.

#### 1. Start the frontend

```powershell
npm.cmd --prefix frontend run dev
```

#### 2. Start the backend

```powershell
.\backend\.venv-local\Scripts\python.exe -m uvicorn backend.main:app --reload
```

You can now browse and search the catalog. Open [the app](http://127.0.0.1:3000) or [the API docs](http://127.0.0.1:8000/docs).

#### 3. Start Qdrant and build the hybrid index

Start Docker Desktop, then run:

```powershell
docker compose up -d qdrant
Invoke-RestMethod http://127.0.0.1:6333/readyz
```

Once Qdrant is ready, build the index manually. The first build downloads the pinned multilingual E5 model.

```powershell
.\backend\.venv-local\Scripts\python.exe -m pip install -r backend/requirements-search.txt
$env:ODISHA_CHUNK_STRATEGY = "section"
.\backend\.venv-local\Scripts\python.exe -m backend.policy_cli index
```

Restart FastAPI from step 2. In default `auto` mode it uses the new hybrid index. To verify, run a search and expand **Search details**, or check that `POST /questions` returns `search_mode: "hybrid"`. Keep the same SQLite database and Qdrant volume to reuse the index. Run `docker compose stop qdrant` to stop Qdrant and retain the index.

## Deploy the public demo

See the [deployment and developer guide](docs/deployment-and-operations.md) for CI/CD, configuration, MCP servers, policy imports, and benchmarking.
