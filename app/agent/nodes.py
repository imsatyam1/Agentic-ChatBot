from langgraph.prebuilt import ToolNode
from app.agent.state import ChatState
from app.agent.tools import llm_with_tool, tools


async def chat_node(state: ChatState):
    messages = state["messages"]
    response = await llm_with_tool.ainvoke(messages)
    return {"messages": [response]}


tool_node = ToolNode(tools)
