
import json

from fastapi import APIRouter, status, HTTPException, Request
from fastapi.responses import StreamingResponse
from langchain_core.messages import HumanMessage

from app.api.schemas.chat import ChatRequest

router = APIRouter()


@router.post("/")
async def chat(request: ChatRequest, http_request:Request):

    chatbot = http_request.app.state.chatbot

    config = {
        "configurable": { "thread_id": request.thread_id },
        "metadata": {
            "thread_id": request.thread_id
        },
        "run_name": "chat_turn"
    }

    # Initialize graph state
    initial_state = {
        "messages": [
            HumanMessage(content=request.query)
        ]
    }

    async def generate():

        try:
            async for message, metadata in chatbot.astream(
                initial_state,
                config=config,
                stream_mode="messages"
            ):

                if metadata.get("langgraph_node") != "chat_node":
                    continue

                if message.content:

                    yield (
                        f"data: {json.dumps({'content': message.content})}\n\n"
                    )

            yield "data: [DONE]\n\n"

        except Exception as e:
            error = json.dumps({"error": str(e)})
            yield f"event: error\ndata: {error}\n\n"

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no"
        }
    )

@router.get("/chat-history/{thread_id}")
async def get_chatHistory(thread_id: str, http_request: Request):

    chatbot = http_request.app.state.chatbot

    config = {
        "configurable": {
            "thread_id": thread_id
        }
    }

    try:

        state_snapshot = await chatbot.aget_state(config)

        # check wheter thread exists

        if not state_snapshot.values:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Conversation not found"
            )

        messages = state_snapshot.values.get("messages", [])

        return {
            "thread_id": thread_id,
            "messages": [
                {
                    "id": str(message.id),
                    "role": (
                        "user"
                        if message.type == "human"
                        else "assistant"
                    ),
                    "content": message.content
                }
                for message in messages
                if message.type in ("human", "ai") and message.content
            ]
        }

    except HTTPException:
        raise

    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve conversation messages"
        ) from e



