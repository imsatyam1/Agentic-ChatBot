from langgraph.graph import StateGraph, START
from langgraph.prebuilt import tools_condition

from app.agent.state import ChatState
from app.agent.nodes import chat_node, tool_node


def create_graph(checkpointer):
    # create graph
    graph = StateGraph(ChatState)

    # add nodes
    graph.add_node("chat_node", chat_node)
    graph.add_node("tools", tool_node)

    # add edges
    graph.add_edge(START, "chat_node")
    graph.add_conditional_edges("chat_node", tools_condition)
    graph.add_edge("tools", "chat_node")

    return graph.compile(checkpointer=checkpointer)
