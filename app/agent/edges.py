from typing import Literal

from langchain_core.runnables import RunnableConfig
from langgraph.graph import END

from app.agent.state import ChatState


def route_after_chat(
    state: ChatState,
    config: RunnableConfig,
) -> Literal["sql_approval", "tools", "__end__"]:
    """Route tool calls through HITL SQL approval when enabled, or directly to tools."""
    messages = state.get("messages") or []
    if not messages:
        return END

    last_msg = messages[-1]
    tool_calls = getattr(last_msg, "tool_calls", None) or []
    if not tool_calls:
        return END

    require_approval = bool(
        (config or {}).get("configurable", {}).get("require_sql_approval", True)
    )
    has_sql_call = any(tc.get("name") == "execute_readonly_sql" for tc in tool_calls)

    if require_approval and has_sql_call:
        return "sql_approval"

    return "tools"
