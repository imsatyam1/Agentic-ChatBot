from langchain_core.messages import SystemMessage
from langchain_core.runnables import RunnableConfig

from app.agent.state import ChatState
from app.core.prompts import build_analytics_system_prompt
from app.database.registry import (
    BUILTIN_SAMPLE_ID,
    get_connection_dialect,
    list_connections,
)


def create_chat_node(llm_with_tools):
    """Create the parent LangGraph chat node bound to delegation and analysis tools."""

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
