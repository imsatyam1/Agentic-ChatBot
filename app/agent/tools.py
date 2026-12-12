import json
import uuid
from typing import Any, Literal

from langchain_core.runnables import RunnableConfig
from langchain_core.tools import BaseTool, StructuredTool, tool
from pydantic import BaseModel, Field

from app.database.registry import (
    BUILTIN_SAMPLE_ID,
    execute_readonly_sql_for_connection,
    get_table_schema_for_connection,
    list_connections,
    list_tables_for_connection,
)
from app.services.report_service import create_docx_report

DEFAULT_CHART_COLORS = [
    "#3b82f6",
    "#10b981",
    "#f59e0b",
    "#ec4899",
    "#8b5cf6",
    "#06b6d4",
]


class ChartSeriesItem(BaseModel):
    key: str = Field(..., description="Field name in each data object to plot on the Y axis / slice value")
    label: str = Field(..., description="Human-readable legend label")
    color: str | None = Field(default=None, description="Optional hex color, e.g. #3b82f6")


class ReportKpiItem(BaseModel):
    label: str
    value: str
    delta: str = ""


class ReportSectionItem(BaseModel):
    heading: str
    body: str = ""
    bullets: list[str] = Field(default_factory=list)


class ReportTableItem(BaseModel):
    title: str = ""
    columns: list[str]
    rows: list[list[Any]]


@tool
def ask_database(question: str) -> dict[str, Any]:
    """
    Delegate a natural-language database question to the SQL Analytics Subgraph.
    The subgraph discovers tables & schemas, drafts read-only SQL, waits for human approval,
    executes the query (with automatic self-correction on SQL errors), and returns verified rows.
    Call this tool by itself when database data is needed.
    """
    # Routed directly to the `sql_agent` subgraph node by `route_after_chat`.
    return {"question": question}


@tool
def build_report(topic: str) -> dict[str, Any]:
    """
    Delegate an end-to-end executive Word (.docx) report request to the Report Builder Subgraph.
    The subgraph inspects the schema, plans analytical SQL queries, obtains human approval,
    gathers query results and charts, drafts executive sections, and renders a downloadable .docx file.
    Call this tool by itself when the user asks to generate, create, export, or download a report.
    """
    # Routed directly to the `report_agent` subgraph node by `route_after_chat`.
    return {"topic": topic}


@tool
def build_visualization(request: str, data_context: str = "") -> dict[str, Any]:
    """
    Delegate chart creation to the Visualization Subgraph after database data has been fetched.
    The subgraph chooses the optimal chart type (bar, line, area, pie), shapes numeric series,
    validates keys, and emits an interactive chart in the UI. Call this tool by itself.
    """
    # Routed directly to the `visualization_agent` subgraph node by `route_after_chat`.
    return {"request": request, "data_context": data_context}


@tool
def calculator(first_num: float, second_num: float, operation: str) -> dict[str, Any]:
    """
    Perform a basic arithmetic operation on two numbers.
    Supported operations: add, sub, mul, div, pct_change
    """
    op = operation.strip().lower()
    try:
        if op == "add":
            result = first_num + second_num
        elif op == "sub":
            result = first_num - second_num
        elif op == "mul":
            result = first_num * second_num
        elif op == "div":
            if second_num == 0:
                return {"error": "Division by zero is not allowed"}
            result = first_num / second_num
        elif op == "pct_change":
            if first_num == 0:
                return {"error": "Base value (first_num) cannot be zero for pct_change"}
            result = ((second_num - first_num) / first_num) * 100.0
        else:
            return {"error": f"Unsupported operation '{operation}'"}

        return {
            "first_num": first_num,
            "second_num": second_num,
            "operation": op,
            "result": round(result, 6),
        }
    except Exception as e:
        return {"error": str(e)}


@tool
def generate_chart(
    chart_type: Literal["bar", "line", "area", "pie"],
    title: str,
    x_key: str,
    series: list[ChartSeriesItem],
    data: list[dict[str, Any]],
    subtitle: str = "",
    value_format: Literal["number", "currency", "percent"] = "number",
) -> dict[str, Any]:
    """
    Create an interactive chart rendered directly in the user interface.
    Use 'bar' for category comparisons, 'line' or 'area' for time-series trends,
    and 'pie' for share/composition breakdowns (use 1 series item for pie).
    """
    if not data:
        return {"error": "Chart data must contain at least one row."}
    if not series:
        return {"error": "Chart series must contain at least one metric."}

    normalized_series = []
    for idx, item in enumerate(series):
        normalized_series.append(
            {
                "key": item.key,
                "label": item.label,
                "color": item.color or DEFAULT_CHART_COLORS[idx % len(DEFAULT_CHART_COLORS)],
            }
        )

    return {
        "__type": "chart",
        "id": f"chart_{uuid.uuid4().hex[:10]}",
        "type": chart_type,
        "title": title.strip() or "Analysis Chart",
        "subtitle": subtitle.strip(),
        "xKey": x_key,
        "series": normalized_series,
        "data": data[:100],
        "valueFormat": value_format,
    }


@tool
def generate_report(
    title: str,
    executive_summary: str,
    kpis: list[ReportKpiItem] | None = None,
    sections: list[ReportSectionItem] | None = None,
    tables: list[ReportTableItem] | None = None,
    sql_queries: list[str] | None = None,
    config: RunnableConfig | None = None,
) -> dict[str, Any]:
    """
    Generate a downloadable Word (.docx) executive analytics report from the findings.
    Returns download metadata that renders a Download Report button in the UI.
    """
    configurable = (config or {}).get("configurable", {})
    thread_id = str(configurable.get("thread_id", ""))
    connection_id = str(configurable.get("connection_id", BUILTIN_SAMPLE_ID))

    connection_label = connection_id
    for conn in list_connections():
        if conn["id"] == connection_id:
            connection_label = f"{conn['name']} ({conn['db_type']})"
            break

    return create_docx_report(
        title=title,
        executive_summary=executive_summary,
        kpis=[k.model_dump() for k in (kpis or [])],
        sections=[s.model_dump() for s in (sections or [])],
        tables=[t.model_dump() for t in (tables or [])],
        sql_queries=sql_queries or [],
        connection_label=connection_label,
        thread_id=thread_id,
    )


class _EmptyArgs(BaseModel):
    pass


class _GetTableSchemaArgs(BaseModel):
    table_names: list[str] = Field(
        default_factory=list,
        description="List of table names to inspect. Pass empty list to inspect all tables.",
    )


class _ExecuteSqlArgs(BaseModel):
    sql: str = Field(
        ...,
        description="Single read-only SELECT or WITH SQL query to execute against the selected database.",
    )


def extract_mcp_result(raw_result: Any) -> Any:
    """Normalize MCP tool output (content blocks or JSON string) into clean Python/JSON data."""
    if isinstance(raw_result, list):
        texts = [
            block.get("text", "")
            for block in raw_result
            if isinstance(block, dict) and block.get("type") == "text"
        ]
        joined = "\n".join(t for t in texts if t)
        if joined:
            try:
                return json.loads(joined)
            except json.JSONDecodeError:
                return joined
    if isinstance(raw_result, str):
        try:
            return json.loads(raw_result)
        except json.JSONDecodeError:
            return raw_result
    return raw_result


def wrap_mcp_sql_tools(mcp_tools: list[BaseTool]) -> list[BaseTool]:
    """
    Wrap MCP SQL tools so `connection_id` is always injected server-side from
    LangGraph RunnableConfig rather than exposed as an LLM-controllable argument.
    """
    by_name = {t.name: t for t in mcp_tools}

    async def _list_tables(config: RunnableConfig) -> Any:
        connection_id = str(
            (config or {}).get("configurable", {}).get("connection_id", BUILTIN_SAMPLE_ID)
        )
        mcp_tool = by_name["list_tables"]
        raw = await mcp_tool.ainvoke({"connection_id": connection_id}, config=config)
        return extract_mcp_result(raw)

    async def _get_table_schema(
        table_names: list[str],
        config: RunnableConfig,
    ) -> Any:
        connection_id = str(
            (config or {}).get("configurable", {}).get("connection_id", BUILTIN_SAMPLE_ID)
        )
        mcp_tool = by_name["get_table_schema"]
        raw = await mcp_tool.ainvoke(
            {"table_names": table_names, "connection_id": connection_id},
            config=config,
        )
        return extract_mcp_result(raw)

    async def _execute_readonly_sql(
        sql: str,
        config: RunnableConfig,
    ) -> Any:
        connection_id = str(
            (config or {}).get("configurable", {}).get("connection_id", BUILTIN_SAMPLE_ID)
        )
        mcp_tool = by_name["execute_readonly_sql"]
        raw = await mcp_tool.ainvoke(
            {"sql": sql, "connection_id": connection_id},
            config=config,
        )
        return extract_mcp_result(raw)

    return [
        StructuredTool.from_function(
            coroutine=_list_tables,
            name="list_tables",
            description="List all user-accessible tables and views in the active database.",
            args_schema=_EmptyArgs,
        ),
        StructuredTool.from_function(
            coroutine=_get_table_schema,
            name="get_table_schema",
            description="Inspect columns, data types, primary/foreign keys, and sample rows for specified table names.",
            args_schema=_GetTableSchemaArgs,
        ),
        StructuredTool.from_function(
            coroutine=_execute_readonly_sql,
            name="execute_readonly_sql",
            description="Execute a single read-only SELECT or WITH SQL query and return rows (max 100).",
            args_schema=_ExecuteSqlArgs,
        ),
    ]


def build_local_fallback_sql_tools() -> list[BaseTool]:
    """Direct SQLAlchemy tool bindings used if MCP session is unavailable (e.g. unit tests)."""

    @tool
    def list_tables(config: RunnableConfig) -> dict[str, Any]:
        """List all user-accessible tables and views in the active database."""
        connection_id = str(
            (config or {}).get("configurable", {}).get("connection_id", BUILTIN_SAMPLE_ID)
        )
        return {"connection_id": connection_id, "tables": list_tables_for_connection(connection_id)}

    @tool
    def get_table_schema(table_names: list[str], config: RunnableConfig) -> dict[str, Any]:
        """Inspect columns, data types, primary/foreign keys, and sample rows for specified table names."""
        connection_id = str(
            (config or {}).get("configurable", {}).get("connection_id", BUILTIN_SAMPLE_ID)
        )
        return get_table_schema_for_connection(connection_id, table_names, include_samples=True)

    @tool
    def execute_readonly_sql(sql: str, config: RunnableConfig) -> dict[str, Any]:
        """Execute a single read-only SELECT or WITH SQL query and return rows (max 100)."""
        connection_id = str(
            (config or {}).get("configurable", {}).get("connection_id", BUILTIN_SAMPLE_ID)
        )
        return execute_readonly_sql_for_connection(connection_id, sql, max_rows=100)

    return [list_tables, get_table_schema, execute_readonly_sql]


PARENT_AGENT_TOOLS: list[BaseTool] = [
    ask_database,
    build_report,
    build_visualization,
    calculator,
]

LOCAL_ANALYSIS_TOOLS: list[BaseTool] = [calculator, generate_chart, generate_report]
