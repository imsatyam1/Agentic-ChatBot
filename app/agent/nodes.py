from app.core.llm import llm
from app.agent.state import ChatState


async def chat_node(state: ChatState):
    messages = state["messages"]

    response = await llm.ainvoke(messages)

    return {
        "messages": [response]
    }