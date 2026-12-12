"""Generic read-only SQLAlchemy MCP Server supporting PostgreSQL, MySQL, and SQLite."""

import sys
from pathlib import Path

# Ensure project root is on sys.path before importing `app.*`
_ROOT = str(Path(__file__).resolve().parents[2])
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from mcp.server.fastmcp import FastMCP  # noqa: E402
from app.database.registry import (  # noqa: E402
    BUILTIN_SAMPLE_ID,
    execute_readonly_sql_for_connection,
    get_table_schema_for_connection,
    list_tables_for_connection,
)

mcp = FastMCP("sql-analytics-mcp")


@mcp.tool()
def list_tables(connection_id: str = BUILTIN_SAMPLE_ID) -> dict:
    """List user-accessible tables and views for the specified database connection."""
    tables = list_tables_for_connection(connection_id)
    return {
        "connection_id": connection_id,
        "tables": tables,
    }


@mcp.tool()
def get_table_schema(
    table_names: list[str],
    connection_id: str = BUILTIN_SAMPLE_ID,
) -> dict:
    """Inspect columns, data types, keys, and sample rows for the given table names."""
    return get_table_schema_for_connection(connection_id, table_names, include_samples=True)


@mcp.tool()
def execute_readonly_sql(
    sql: str,
    connection_id: str = BUILTIN_SAMPLE_ID,
) -> dict:
    """Execute a single read-only SELECT or WITH SQL query and return structured rows."""
    return execute_readonly_sql_for_connection(connection_id, sql, max_rows=100)


if __name__ == "__main__":
    mcp.run(transport="stdio")
