import asyncio
import hashlib
import json
import logging
import re
from urllib.parse import urlsplit

from mcp.types import TextContent

from backend.mcp_client import connect_server, list_server_tools

logger = logging.getLogger(__name__)
RESULT_BLOCK = re.compile(
    r"^(?:Title: (?P<title>[^\n]*)\n)?(?:ID: [^\n]*\n)?"
    r"URL: (?P<url>[^\n]+)\nContent: (?P<content>.*?)(?=\n\n(?:Title: |ID: |URL: |Images:)|\Z)",
    re.MULTILINE | re.DOTALL,
)


def result_passages(result):
    if result.isError:
        raise ValueError("Tavily returned a tool error")
    data = result.structuredContent
    rows = data.get("results") if data else None
    if rows is None:
        for block in result.content:
            if not isinstance(block, TextContent):
                continue
            content = block.text.replace("\r\n", "\n")
            try:
                decoded = json.loads(content)
            except ValueError:
                if "Detailed Results:" not in content:
                    continue
                rows = [match.groupdict() for match in RESULT_BLOCK.finditer(content)]
            else:
                rows = decoded.get("results") if isinstance(decoded, dict) else None
            if rows is not None:
                break
    if not isinstance(rows, list):
        raise ValueError("Missing Tavily search results")
    passages = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        url, content = row.get("url"), row.get("content")
        if not isinstance(url, str) or not isinstance(content, str) or not content.strip():
            continue
        try:
            parsed = urlsplit(url.strip())
        except ValueError:
            continue
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username is not None:
            continue
        url = parsed.geturl()
        title = row.get("title")
        published = row.get("published_date")
        passages[url] = {
            "id": "web-" + hashlib.sha256(url.encode()).hexdigest()[:20],
            "title": title.strip()[:200] if isinstance(title, str) and title.strip() else parsed.hostname,
            "url": url,
            "topic": "Web search result",
            "text": content.strip()[:1200],
            "version": published[:40] if isinstance(published, str) and published else "Publication date unavailable",
            "source": "web",
        }
        if len(passages) == 5:
            break
    return list(passages.values())


async def search_mcp(query):
    async with connect_server("tavily") as session:
        tools = await list_server_tools(session)
        name = next((tool.name for tool in tools if tool.name in {"tavily_search", "tavily-search"}), None)
        if name is None:
            raise ValueError("Tavily search tool is unavailable")
        result = await session.call_tool(name, {
            "query": query[:400],
            "search_depth": "basic",
            "max_results": 5,
        })
        return result_passages(result)


def search_web(query):
    try:
        return asyncio.run(asyncio.wait_for(search_mcp(query), timeout=10))
    except Exception as error:
        # Transport failures may be wrapped by the MCP SDK's AnyIO task group.
        logger.warning("Tavily MCP search failed (%s)", type(error).__name__)
        return None
