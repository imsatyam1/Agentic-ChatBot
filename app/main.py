
import app.config  # noqa: F401  # Ensure .env is loaded into os.environ before LangGraph/LangChain imports

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException
from contextlib import asynccontextmanager

import logfire

from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from app.api.routes import health, chat
from app.agent.graph import create_graph

from app.middleware.request_logging import RequestLoggingMiddleware
from app.exceptions.base import AppException

from app.exceptions.handlers import (
    app_exception_handler,
    http_exception_handler,
    validation_exception_handler,
    unexpected_exception_handler
)


@asynccontextmanager
async def lifespan(app: FastAPI):

    async with AsyncSqliteSaver.from_conn_string(
        "checkpoints.db"
    ) as checkpointer:

        await checkpointer.setup()

        app.state.chatbot = create_graph(checkpointer)

        yield

app = FastAPI(
    title="Agentic RAG API",
    description="Agentic RAG application built with Python and FastAPI",
    version="1.0.0",
    lifespan=lifespan
)


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"]
)

app.add_middleware(RequestLoggingMiddleware)


app.add_exception_handler(AppException, app_exception_handler)
app.add_exception_handler(StarletteHTTPException, http_exception_handler)
app.add_exception_handler(RequestValidationError, validation_exception_handler)
app.add_exception_handler(Exception, unexpected_exception_handler)


logfire.instrument_fastapi(app)


app.include_router(
    health.router,
    tags=["Health"]
)

app.include_router(
    chat.router,
    prefix="/api/v1/chat",
    tags=["Chat"]
)


@app.get("/")
async def root():
    return {
        "success": True,
        "message": "Welcome to Agentic RAG API"
    }
