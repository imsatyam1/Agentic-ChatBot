from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException

import logfire

from app.api.routes import health, chat

from app.middleware.request_logging import RequestLoggingMiddleware

from app.exceptions.base import AppException

from app.exceptions.handlers import (
    app_exception_handler,
    http_exception_handler,
    validation_exception_handler,
    unexpected_exception_handler
)


app = FastAPI(
    title="Agentic RAG API",
    description="Agentic RAG application built with Python and FastAPI",
    version="1.0.0"
)


# -----------------------------
# Middleware
# -----------------------------

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"]
)

app.add_middleware(RequestLoggingMiddleware)


# -----------------------------
# Exception Handlers
# -----------------------------

app.add_exception_handler(
    AppException,
    app_exception_handler
)

app.add_exception_handler(
    StarletteHTTPException,
    http_exception_handler
)

app.add_exception_handler(
    RequestValidationError,
    validation_exception_handler
)

app.add_exception_handler(
    Exception,
    unexpected_exception_handler
)


# -----------------------------
# Logfire Instrumentation
# -----------------------------

logfire.instrument_fastapi(app)


# -----------------------------
# API Routers
# -----------------------------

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