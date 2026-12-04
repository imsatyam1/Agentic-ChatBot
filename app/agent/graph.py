from langgraph.graph import StateGraph, START, END

from app.agent.state import ChatState
from app.agent.nodes import chat_node


def create_graph(checkpointer):

    # create graph
    graph = StateGraph(ChatState)

    # add node
    graph.add_node("chat_node", chat_node)

    # add edges
    graph.add_edge(START, "chat_node")
    graph.add_edge("chat_node", END)

    return graph.compile(checkpointer=checkpointer)