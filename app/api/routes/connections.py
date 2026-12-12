from fastapi import APIRouter, HTTPException, status

from app.api.schemas.chat import ConnectionCreateRequest, ConnectionPayload
from app.database.registry import (
    build_dsn,
    create_connection,
    delete_connection,
    get_connection_overview,
    list_connections,
    test_connection,
)

router = APIRouter()


@router.get("/")
async def get_connections():
    return {
        "connections": list_connections(),
    }


@router.post("/test")
async def test_db_connection(payload: ConnectionPayload):
    try:
        dsn, host_label = build_dsn(
            db_type=payload.db_type,
            connection_url=payload.connection_url,
            host=payload.host,
            port=payload.port,
            database=payload.database,
            username=payload.username,
            password=payload.password,
            file_path=payload.file_path,
            sslmode=payload.sslmode,
        )
        result = test_connection(dsn)
        return {
            **result,
            "host_label": host_label,
        }
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        ) from e
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Connection failed: {e}",
        ) from e


@router.post("/", status_code=status.HTTP_201_CREATED)
async def add_connection(payload: ConnectionCreateRequest):
    try:
        dsn, host_label = build_dsn(
            db_type=payload.db_type,
            connection_url=payload.connection_url,
            host=payload.host,
            port=payload.port,
            database=payload.database,
            username=payload.username,
            password=payload.password,
            file_path=payload.file_path,
            sslmode=payload.sslmode,
        )
        created = create_connection(
            name=payload.name,
            db_type=payload.db_type,
            dsn=dsn,
            host_label=host_label,
        )
        return created
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        ) from e
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to save connection: {e}",
        ) from e


@router.delete("/{connection_id}")
async def remove_connection(connection_id: str):
    try:
        deleted = delete_connection(connection_id)
        if not deleted:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Connection not found",
            )
        return {"deleted": True, "id": connection_id}
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        ) from e


@router.get("/{connection_id}/schema")
async def get_schema(connection_id: str):
    try:
        return get_connection_overview(connection_id)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(e),
        ) from e
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to inspect schema: {e}",
        ) from e
