
from fastapi import APIRouter

from langchain_core.messages import HumanMessage

from app.agent.graph import chatbot
from app.api.schemas.chat import ChatRequest, ChatResponse


router = APIRouter()


@router.post("/", response_model=ChatResponse)
async def chat(request: ChatRequest):

    config = {
        "configurable": {
            "thread_id": request.thread_id
        }
    }

    # Initialize graph state
    initial_state = {
        "messages": [
            HumanMessage(content=request.query)
        ]
    }

    # Execute LangGraph asynchronously
    result = await chatbot.ainvoke(initial_state, config=config)

    # Extract final response
    answer = result["messages"][-1].content

    return ChatResponse(
        answer=answer
    )
