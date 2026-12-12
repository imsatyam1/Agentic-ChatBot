from typing import Literal

from langgraph.graph import END

from app.agent.state import ChatState


def route_after_chat(
    state: ChatState,
) -> Literal["sql_agent", "report_agent", "visualization_agent", "tools", "__end__"]:
    """Route database, report, and chart requests to specialized subgraphs and local tools to `tools`."""
    messages = state.get("messages") or []
    if not messages:
        return END

    last_msg = messages[-1]
    tool_calls = getattr(last_msg, "tool_calls", None) or []
    if not tool_calls:
        return END

    if any(tc.get("name") == "ask_database" for tc in tool_calls):
        return "sql_agent"

    if any(tc.get("name") == "build_report" for tc in tool_calls):
        return "report_agent"

    if any(tc.get("name") == "build_visualization" for tc in tool_calls):
        return "visualization_agent"

    return "tools"
