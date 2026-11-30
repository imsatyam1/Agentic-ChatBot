
from pydantic import BaseModel, Field


class ChatRequest(BaseModel):
    query: str = Field(
        ...,
        min_length=1,
        max_length=5000,
        description="User query"
    )
    thread_id: str


class ChatResponse(BaseModel):
    answer: str
