"""Deploy the tested GitHub commit and wait for Render to make it live."""
import json
import os
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def main():
    service = os.environ["RENDER_SERVICE_ID"]
    origin = f"https://api.render.com/v1/services/{service}/deploys"
    headers = {"Authorization": f"Bearer {os.environ['RENDER_API_KEY']}", "Content-Type": "application/json"}
    commit = os.environ["GITHUB_SHA"]
    with urlopen(Request(origin, json.dumps({"commitId": commit}).encode(), headers), timeout=30) as response:
        deploy_id = json.load(response)["id"]
    deadline = time.monotonic() + 900
    while time.monotonic() < deadline:
        with urlopen(Request(f"{origin}/{deploy_id}", headers=headers), timeout=30) as response:
            deploy = json.load(response)
        status = deploy["status"]
        print(f"Render deployment: {status}", flush=True)
        if status == "live":
            if deploy.get("commit", {}).get("id") != commit:
                raise SystemExit("Render returned an unexpected commit")
            return
        if status in {"build_failed", "update_failed", "pre_deploy_failed", "canceled", "deactivated"}:
            raise SystemExit(f"Render deployment ended with status {status}")
        time.sleep(10)
    raise SystemExit("Timed out waiting for Render")


if __name__ == "__main__":
    try:
        main()
    except HTTPError as error:
        raise SystemExit(f"Render deployment API returned HTTP {error.code}") from None
