from langgraph.graph import END, START, StateGraph
from langgraph.prebuilt import ToolNode

from app.agent.edges import route_after_chat
from app.agent.nodes import create_chat_node, sql_approval_node
from app.agent.state import ChatState
from app.core.llm import llm


def create_graph(checkpointer, tools):
    """Compile the LangGraph agent with MCP DB tools, local analysis tools, and HITL SQL approval."""
    llm_with_tools = llm.bind_tools(tools)
    chat_node = create_chat_node(llm_with_tools)
    tool_node = ToolNode(tools)

    graph = StateGraph(ChatState)
    graph.add_node("chat_node", chat_node)
    graph.add_node("sql_approval", sql_approval_node)
    graph.add_node("tools", tool_node)

    graph.add_edge(START, "chat_node")
    graph.add_conditional_edges(
        "chat_node",
        route_after_chat,
        {
            "sql_approval": "sql_approval",
            "tools": "tools",
            END: END,
        },
    )
    graph.add_edge("tools", "chat_node")

    return graph.compile(checkpointer=checkpointer)
