import re
from fastapi import APIRouter, HTTPException, Query, status
from fastapi.responses import FileResponse

from app.services.report_service import resolve_report_path

router = APIRouter()


@router.get("/{report_id}/download")
async def download_report(
    report_id: str,
    filename: str = Query(default="analytics_report.docx"),
):
    try:
        report_path = resolve_report_path(report_id)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        ) from e
    except FileNotFoundError as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(e),
        ) from e

    safe_name = re.sub(r"[^a-zA-Z0-9._-]", "_", filename.strip()) or f"{report_id}.docx"
    if not safe_name.lower().endswith(".docx"):
        safe_name = f"{safe_name}.docx"

    return FileResponse(
        path=report_path,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        filename=safe_name,
    )
