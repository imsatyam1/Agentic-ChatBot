from typing import Literal
from pydantic import BaseModel, Field


class ChatRequest(BaseModel):
    query: str = Field(
        ...,
        min_length=1,
        max_length=5000,
        description="User query",
    )
    thread_id: str
    connection_id: str = Field(
        default="sample",
        description="Selected database connection identifier",
    )


class ResumeChatRequest(BaseModel):
    thread_id: str
    connection_id: str = Field(default="sample")
    action: Literal["approve", "edit", "reject"]
    edited_sql: str | None = None
    edited_queries: dict[str, str] | None = None
    feedback: str | None = None


class ChatResponse(BaseModel):
    answer: str


class ConnectionPayload(BaseModel):
    db_type: Literal["postgresql", "mysql", "sqlite"]
    connection_url: str | None = None
    host: str | None = None
    port: int | None = None
    database: str | None = None
    username: str | None = None
    password: str | None = None
    file_path: str | None = None
    sslmode: str | None = None


class ConnectionCreateRequest(ConnectionPayload):
    name: str = Field(..., min_length=1, max_length=80)
