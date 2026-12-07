"""Check the deployed catalog and search through either public endpoint."""
import argparse
import json
from urllib.request import Request, urlopen


def read_json(url, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    request = Request(url, data, {"Content-Type": "application/json"})
    with urlopen(request, timeout=90) as response:
        return json.load(response)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin")
    parser.add_argument("--frontend", action="store_true")
    parser.add_argument("--require-providers", action="store_true")
    parser.add_argument("--search-mode", choices=("bm25", "hybrid"), default="bm25")
    args = parser.parse_args()
    origin = args.origin.strip().rstrip("/")
    api = origin + "/api" if args.frontend else origin
    if args.frontend:
        with urlopen(origin, timeout=30) as response:
            if b"Odisha Scheme Finder" not in response.read():
                raise SystemExit("The public URL did not serve the Scheme Finder")
    if read_json(api + "/health").get("status") != "ok":
        raise SystemExit("FastAPI health check failed")
    if not read_json(api + "/schemes"):
        raise SystemExit("Scheme catalog is empty")
    payload = {
        "question": "What marks do I need for the e-Medhabruti UG Merit scholarship in Odisha?",
        "filters": {"scheme_id": "ug-merit"},
    }
    if args.frontend:
        request = Request(api + "/discover/stream", json.dumps(payload).encode(), {"Content-Type": "application/json"})
        with urlopen(request, timeout=90) as response:
            events = [json.loads(line) for line in response if line.strip()]
        if len(events) < 2 or events[0]["type"] != "progress" or events[-1]["type"] != "result":
            raise SystemExit("The frontend proxy did not return a complete search stream")
        answer = events[-1]["result"]["answer"]
    else:
        answer = read_json(api + "/questions", payload)
    if answer.get("search_mode") != args.search_mode:
        raise SystemExit(f"Expected Qdrant search mode {args.search_mode}, got {answer.get('search_mode')}")
    mode = answer.get("mode")
    web_status = answer.get("web_search")
    print(f"Qdrant {args.search_mode} confirmed. Answer mode: {mode}. Tavily: {web_status}.")
    if args.require_providers and (mode != "generated" or web_status != "completed" or not answer.get("citations")):
        raise SystemExit("The live search and cited Groq answer did not both succeed")


if __name__ == "__main__":
    main()
