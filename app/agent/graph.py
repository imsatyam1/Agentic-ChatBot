from langgraph.graph import StateGraph, START, END
from langgraph.checkpoint.memory import InMemorySaver
from app.agent.state import ChatState
from app.agent.nodes import chat_node


# Create graph
graph = StateGraph(ChatState)

# Register node
graph.add_node("chat_node", chat_node)

# Define workflow
graph.add_edge(START, "chat_node")
graph.add_edge("chat_node", END)

# Initalize checkponter
checkpointer = InMemorySaver()

# Compile graph
chatbot = graph.compile(checkpointer=checkpointer)