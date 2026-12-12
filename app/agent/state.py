from typing import Annotated, TypedDict, Any

from langchain_core.messages import BaseMessage
from langgraph.graph.message import add_messages


class ChatState(TypedDict):
    messages: Annotated[list[BaseMessage], add_messages]


class SqlSubgraphState(TypedDict, total=False):
    # Shared with parent ChatState only for reading the ask_database call
    # and appending the single final verified ToolMessage on exit.
    messages: Annotated[list[BaseMessage], add_messages]
    # Private subgraph-only fields (kept out of ChatState["messages"])
    question: str
    tool_call_id: str
    tables: list[str]
    schema_context: str
    sql_query: str
    sql_rationale: str
    sql_error: str
    retry_count: int

class ReportSubgraphState(TypedDict, total=False):
    messages: Annotated[list[BaseMessage], add_messages]
    # Private subgraph-only fields
    topic: str
    tool_call_id: str
    schema_context: str
    report_title: str
    planned_queries: list[dict[str, str]]
    query_results: list[dict[str, Any]]
    charts: list[dict[str, Any]]
    executive_summary: str
    kpis: list[dict[str, Any]]
    sections: list[dict[str, Any]]
    tables: list[dict[str, Any]]
    feedback: str
    retry_count: int


class VisualizationSubgraphState(TypedDict, total=False):
    messages: Annotated[list[BaseMessage], add_messages]
    # Private subgraph-only fields
    request: str
    data_context: str
    tool_call_id: str
    columns: list[str]
    raw_rows: list[dict[str, Any]]
    chart_type: str
    chart_title: str
    chart_subtitle: str
    x_key: str
    series: list[dict[str, Any]]
    value_format: str
    shaped_data: list[dict[str, Any]]
    viz_error: str
    retry_count: int
