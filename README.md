# Odisha Scholarship Finder

A FastAPI and Next.js project to find Odisha government schemes, ask source-linked questions, or see which catalog schemes fit your profile.

[Open the live app](https://odisha-scheme-finder-ai.vercel.app)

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

Install Python 3.12 with the Windows Python launcher (`py`) and Node.js 22. Run the commands from the repository root in PowerShell.

### Install dependencies

```powershell
py -3.12 -m venv backend/.venv-local
.\backend\.venv-local\Scripts\python.exe -m pip install -r backend/requirements.txt
npm.cmd --prefix frontend ci
```

### Start the backend

```powershell
.\backend\.venv-local\Scripts\python.exe -m uvicorn backend.main:app --reload
```

FastAPI serves [API docs](http://127.0.0.1:8000/docs).

### Start the frontend

In a separate terminal, run:

```powershell
npm.cmd --prefix frontend run dev
```

Open [the local app](http://127.0.0.1:3000).

### Start Qdrant and build the local hybrid index

For a fresh clone, install and start Docker Desktop with Compose, then run this from the repository root:

```powershell
docker compose up -d qdrant
```

If you already have the native Windows Qdrant executable in `backend/source-downloads/qdrant-local`, you can use it instead. The executable and its storage are outside the cloned files. Start it from the repository root in a separate terminal and keep that terminal open.

```powershell
Set-Location backend/source-downloads/qdrant-local
$env:QDRANT__SERVICE__HOST = "127.0.0.1"
$env:QDRANT__TELEMETRY_DISABLED = "true"
$env:QDRANT__STORAGE__STORAGE_PATH = Join-Path (Get-Location).Path "storage"
.\qdrant.exe
```

Both startup methods use port `6333`, so run only one.

From a terminal at the repository root, check that Qdrant is ready:

```powershell
Invoke-RestMethod http://127.0.0.1:6333/readyz
```

Build the hybrid index if you have never built it for this Qdrant storage or if the catalog has changed:

```powershell
.\backend\.venv-local\Scripts\python.exe -m pip install -r backend/requirements-search.txt
.\backend\.venv-local\Scripts\python.exe -m backend.policy_cli index
```

Restart the backend. Ask a question and open **Search details** to confirm that it reports `hybrid`. The first index build needs internet access to download the multilingual E5 model. Later starts reuse the saved index.

Use Ctrl+C to stop the frontend, backend, and native Qdrant in their respective terminals. For Docker, run `docker compose stop qdrant`.

### Enable live web search and generated answers (optional)

The scheme catalog and local hybrid search work without API keys. Tavily enables live web search, and Groq enables generated answers with citations. You can enable either feature independently.

From the repository root, create the local configuration file if it does not already exist:

```powershell
if (-not (Test-Path backend/.env)) {
    Copy-Item backend/.env.example backend/.env
}
```

Open `backend/.env` and fill in the keys for the features you want. Leave unused values blank.

```dotenv
TAVILY_API_KEY=
GROQ_API_KEY=
```

Restart FastAPI, then ask a question in the local app. Look for **Searching the live web** when Tavily runs and **AI-assisted answer** when Groq generates a reply. Keep your keys in `backend/.env`, which Git ignores. [Get a Tavily key](https://app.tavily.com/) · [Get a Groq key](https://console.groq.com/keys)
