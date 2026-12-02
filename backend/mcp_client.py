import argparse
import asyncio
import json
import os
from contextlib import asynccontextmanager
from datetime import timedelta
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from dotenv import load_dotenv
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.client.streamable_http import streamable_http_client
from pydantic import BaseModel, ConfigDict, Field, model_validator

BACKEND_DIR = Path(__file__).resolve().parent


class ServerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: str | None = None
    bearer_token_env: str | None = None
    command: str | None = None
    cwd: str | None = None
    args: list[str] = Field(default_factory=list)
    env: list[str] = Field(default_factory=list)
    timeout_seconds: int = Field(default=10, ge=1, le=180)

    @model_validator(mode="after")
    def validate_transport(self):
        if bool(self.url) == bool(self.command):
            raise ValueError("Specify either a Streamable HTTP URL or a stdio command")
        if self.url:
            url = urlsplit(self.url)
            if url.scheme not in {"http", "https"} or not url.hostname or url.username is not None:
                raise ValueError("Use an HTTP(S) MCP URL without embedded credentials")
            if self.cwd or self.args or self.env:
                raise ValueError("cwd, args, and env apply to stdio servers")
        elif self.bearer_token_env:
            raise ValueError("bearer_token_env applies to HTTP servers")
        return self


@lru_cache(maxsize=1)
def servers():
    config = json.loads((BACKEND_DIR / "mcp_servers.json").read_text(encoding="utf-8-sig"))
    return {name: ServerConfig.model_validate(entry) for name, entry in config["mcpServers"].items()}


def credential(name):
    return os.getenv(name, "").strip()


def server_enabled(name):
    config = servers().get(name)
    return config is not None and (not config.bearer_token_env or bool(credential(config.bearer_token_env)))


@asynccontextmanager
async def server_transport(config):
    if config.url:
        headers = {}
        if config.bearer_token_env:
            token = credential(config.bearer_token_env)
            if not token:
                raise ValueError(f"Set {config.bearer_token_env} before connecting")
            headers["Authorization"] = f"Bearer {token}"
        async with httpx.AsyncClient(headers=headers, timeout=8) as http:
            async with streamable_http_client(config.url, http_client=http) as (read, write, _):
                yield read, write
    else:
        params = StdioServerParameters(
            command=config.command,
            args=config.args,
            cwd=BACKEND_DIR.parent / (config.cwd or "."),
            env={name: os.environ[name] for name in config.env},
        )
        async with stdio_client(params) as streams:
            yield streams


@asynccontextmanager
async def connect_server(name):
    config = servers().get(name)
    if config is None:
        raise ValueError(f"Unknown MCP server: {name}")
    async with server_transport(config) as (read, write):
        async with ClientSession(read, write, read_timeout_seconds=timedelta(seconds=config.timeout_seconds)) as session:
            await session.initialize()
            yield session


async def list_server_tools(session):
    page = await session.list_tools()
    tools = list(page.tools)
    while page.nextCursor:
        page = await session.list_tools(cursor=page.nextCursor)
        tools.extend(page.tools)
    return tools


async def call_tool(server, tool, arguments):
    async with connect_server(server) as session:
        return await session.call_tool(tool, arguments)


async def list_configured_tools(name):
    async with connect_server(name) as session:
        return await list_server_tools(session)


def main():
    parser = argparse.ArgumentParser(description="List tools on a configured MCP server")
    parser.add_argument("server", choices=sorted(servers()))
    args = parser.parse_args()
    load_dotenv(BACKEND_DIR / ".env", override=False)
    if not server_enabled(args.server):
        parser.exit(1, f"Set {servers()[args.server].bearer_token_env} before connecting.\n")
    try:
        timeout = servers()[args.server].timeout_seconds + 5
        tools = asyncio.run(asyncio.wait_for(list_configured_tools(args.server), timeout=timeout))
    except Exception as error:
        parser.exit(1, f"Could not list tools for {args.server} ({type(error).__name__}).\n")
    for tool in tools:
        print(tool.name)


if __name__ == "__main__":
    main()
