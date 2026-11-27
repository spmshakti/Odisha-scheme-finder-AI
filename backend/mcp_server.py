from mcp.server.fastmcp import FastMCP

from backend.application_windows import (
    ApplicationType,
    ApplicationWindow,
    Scheme,
    check_application_window as lookup_window,
)

mcp = FastMCP("Odisha Scheme Finder")


@mcp.tool()
def check_application_window(
    scheme_id: Scheme, application_type: ApplicationType = "fresh"
) -> ApplicationWindow:
    """Check official notices for the student application window of UG Merit or Gopabandhu."""
    return lookup_window(scheme_id, application_type)


if __name__ == "__main__":
    mcp.run(transport="stdio")
