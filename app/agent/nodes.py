import json
from typing import Literal

from langchain_core.messages import AIMessage, SystemMessage, ToolMessage
from langchain_core.runnables import RunnableConfig
from langgraph.types import Command, interrupt

from app.agent.state import ChatState
from app.core.prompts import build_analytics_system_prompt
from app.database.registry import (
    BUILTIN_SAMPLE_ID,
    get_connection_dialect,
    list_connections,
)


async def sql_approval_node(
    state: ChatState,
    config: RunnableConfig,
) -> Command[Literal["tools", "chat_node"]]:
    """Pause before executing SQL queries when HITL SQL approval is enabled."""
    require_approval = bool(
        (config or {}).get("configurable", {}).get("require_sql_approval", True)
    )
    last_msg = state["messages"][-1]
    tool_calls = getattr(last_msg, "tool_calls", None) or []

    sql_calls = [tc for tc in tool_calls if tc.get("name") == "execute_readonly_sql"]
    if not require_approval or not sql_calls:
        return Command(goto="tools")

    decision = interrupt(
        {
            "type": "sql_approval",
            "tool_calls": [
                {
                    "id": str(tc.get("id") or ""),
                    "sql": str((tc.get("args") or {}).get("sql", "")),
                }
                for tc in sql_calls
            ],
        }
    )

    if not isinstance(decision, dict):
        decision = {}

    action = str(decision.get("action", "reject")).lower()

    if action == "approve":
        return Command(goto="tools")

    if action == "edit":
        edited_sql = str(decision.get("edited_sql") or "").strip()
        updated_calls = []
        for tc in tool_calls:
            if tc.get("name") == "execute_readonly_sql" and edited_sql:
                updated_calls.append(
                    {
                        **tc,
                        "args": {**(tc.get("args") or {}), "sql": edited_sql},
                    }
                )
            else:
                updated_calls.append(tc)

        patched_ai = AIMessage(
            id=last_msg.id,
            content=last_msg.content,
            tool_calls=updated_calls,
        )
        return Command(update={"messages": [patched_ai]}, goto="tools")

    reason = str(
        decision.get("feedback") or "User rejected executing the generated SQL query."
    ).strip()
    rejection_msgs = [
        ToolMessage(
            tool_call_id=str(tc.get("id") or ""),
            name=str(tc.get("name") or "execute_readonly_sql"),
            content=json.dumps({"error": reason}),
        )
        for tc in tool_calls
    ]
    return Command(update={"messages": rejection_msgs}, goto="chat_node")


def create_chat_node(llm_with_tools):
    """Create the LangGraph chat node bound to the active MCP + analysis tools."""

    async def chat_node(state: ChatState, config: RunnableConfig):
        configurable = (config or {}).get("configurable", {})
        connection_id = str(configurable.get("connection_id", BUILTIN_SAMPLE_ID))

        dialect = get_connection_dialect(connection_id)
        connection_name = connection_id
        for conn in list_connections():
            if conn["id"] == connection_id:
                connection_name = conn["name"]
                break

        system_msg = SystemMessage(
            content=build_analytics_system_prompt(dialect=dialect, connection_name=connection_name)
        )
        messages = [system_msg, *state["messages"]]
        response = await llm_with_tools.ainvoke(messages)
        return {"messages": [response]}

    return chat_node
