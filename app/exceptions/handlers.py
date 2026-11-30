import logging

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.exceptions.base import AppException
from app.core.logger import logger


async def app_exception_handler(
    request: Request,
    exc: AppException
):
    logger.warning(
        "Application exception",
        extra={
            "error_code": exc.error_code,
            "status_code": exc.status_code,
            "request_id": getattr(request.state, "request_id", None)
        }
    )

    return JSONResponse(
        status_code=exc.status_code,
        content={
            "success": False,
            "error": {
                "code": exc.error_code,
                "message": exc.message
            },
            "request_id": getattr(request.state, "request_id", None)
        }
    )


async def http_exception_handler(
    request: Request,
    exc: StarletteHTTPException
):
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "success": False,
            "error": {
                "code": "HTTP_ERROR",
                "message": str(exc.detail)
            },
            "request_id": getattr(request.state, "request_id", None)
        }
    )


async def validation_exception_handler(
    request: Request,
    exc: RequestValidationError
):
    logger.warning(
        "Request validation failed",
        extra={
            "request_id": getattr(request.state, "request_id", None),
            "error_count": len(exc.errors())
        }
    )

    return JSONResponse(
        status_code=422,
        content={
            "success": False,
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "Request validation failed",
                "details": [
                    {
                        "field": ".".join(
                            str(part) for part in error["loc"]
                        ),
                        "message": error["msg"],
                        "type": error["type"]
                    }
                    for error in exc.errors()
                ]
            },
            "request_id": getattr(request.state, "request_id", None)
        }
    )


async def unexpected_exception_handler(
    request: Request,
    exc: Exception
):
    logger.exception(
        "Unhandled application exception",
        extra={
            "request_id": getattr(request.state, "request_id", None),
            "path": request.url.path
        }
    )

    return JSONResponse(
        status_code=500,
        content={
            "success": False,
            "error": {
                "code": "INTERNAL_SERVER_ERROR",
                "message": "An unexpected error occurred"
            },
            "request_id": getattr(request.state, "request_id", None)
        }
    )