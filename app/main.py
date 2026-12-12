import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path

import app.config  # noqa: F401  # Ensure .env is loaded into os.environ before LangGraph/LangChain imports

import logfire
from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from langchain_mcp_adapters.client import MultiServerMCPClient
from langchain_mcp_adapters.tools import load_mcp_tools
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.agent.graph import create_graph
from app.agent.tools import LOCAL_ANALYSIS_TOOLS, wrap_mcp_sql_tools
from app.api.routes import chat, connections, health, reports
from app.database.seed_sample import ensure_sample_database
from app.exceptions.base import AppException
from app.exceptions.handlers import (
    app_exception_handler,
    http_exception_handler,
    unexpected_exception_handler,
    validation_exception_handler,
)
from app.middleware.request_logging import RequestLoggingMiddleware

PROJECT_ROOT = str(Path(__file__).resolve().parents[1])


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_sample_database()

    mcp_client = MultiServerMCPClient(
        {
            "sql_analytics": {
                "command": sys.executable,
                "args": ["-m", "app.mcp.sql_server"],
                "cwd": PROJECT_ROOT,
                "env": {**os.environ, "PYTHONPATH": PROJECT_ROOT},
                "transport": "stdio",
            }
        }
    )

    async with AsyncSqliteSaver.from_conn_string("checkpoints.db") as checkpointer:
        await checkpointer.setup()

        async with mcp_client.session("sql_analytics") as mcp_session:
            raw_mcp_tools = await load_mcp_tools(mcp_session)
            bound_sql_tools = wrap_mcp_sql_tools(raw_mcp_tools)
            all_tools = [*bound_sql_tools, *LOCAL_ANALYSIS_TOOLS]

            app.state.mcp_client = mcp_client
            app.state.chatbot = create_graph(checkpointer, all_tools)

            yield


app = FastAPI(
    title="Data Analytics & Text-to-SQL Agent API",
    description="End-to-end Text-to-SQL, Visualization, and Reporting Agent with MCP",
    version="2.0.0",
    lifespan=lifespan,
)


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.add_middleware(RequestLoggingMiddleware)


app.add_exception_handler(AppException, app_exception_handler)
app.add_exception_handler(StarletteHTTPException, http_exception_handler)
app.add_exception_handler(RequestValidationError, validation_exception_handler)
app.add_exception_handler(Exception, unexpected_exception_handler)


logfire.instrument_fastapi(app)


app.include_router(health.router, tags=["Health"])
app.include_router(chat.router, prefix="/api/v1/chat", tags=["Chat"])
app.include_router(connections.router, prefix="/api/v1/connections", tags=["Connections"])
app.include_router(reports.router, prefix="/api/v1/reports", tags=["Reports"])


@app.get("/")
async def root():
    return {
        "success": True,
        "message": "Welcome to Data Analytics & Text-to-SQL Agent API",
    }
