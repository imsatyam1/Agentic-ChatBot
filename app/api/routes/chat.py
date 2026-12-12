import json
from typing import Any

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from langchain_core.messages import HumanMessage
from langgraph.types import Command

from app.api.schemas.chat import ChatRequest, ResumeChatRequest
from app.database.registry import get_engine_for_connection

router = APIRouter()


def _parse_json_maybe(raw: Any) -> Any:
    if isinstance(raw, (dict, list)):
        return raw
    if isinstance(raw, str):
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            return raw
    return raw


def _summarize_tool_output(tool_name: str, parsed: Any) -> tuple[str, str]:
    """Return (status, summary) for a completed tool execution."""
    if isinstance(parsed, dict) and parsed.get("error"):
        return "error", str(parsed["error"])[:220]

    if isinstance(parsed, dict):
        if parsed.get("__type") == "chart":
            return "ok", f"Generated chart: {parsed.get('title', 'Chart')}"
        if parsed.get("__type") == "report":
            return "ok", f"Generated report: {parsed.get('filename', 'report.docx')}"
        if tool_name == "list_tables":
            tables = parsed.get("tables") or []
            return "ok", f"Found {len(tables)} table(s)"
        if tool_name == "get_table_schema":
            tables = parsed.get("tables") or []
            names = ", ".join(str(t.get("table", "")) for t in tables[:4])
            suffix = "..." if len(tables) > 4 else ""
            return "ok", f"Inspected {len(tables)} table(s): {names}{suffix}"
        if tool_name == "execute_readonly_sql":
            rows = parsed.get("row_count", 0)
            ms = parsed.get("execution_ms")
            suffix = f" in {ms}ms" if ms is not None else ""
            trunc = " (truncated to 100)" if parsed.get("truncated") else ""
            return "ok", f"Returned {rows} row(s){suffix}{trunc}"
        if tool_name == "calculator":
            return "ok", f"Result: {parsed.get('result')}"

    return "ok", "Completed"


def _extract_content_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and item.get("type") == "text":
                parts.append(str(item.get("text", "")))
        return "".join(parts)
    return ""


def _extract_pending_interrupt(state_snapshot: Any) -> dict[str, Any] | None:
    tasks = getattr(state_snapshot, "tasks", None) or ()
    for task in tasks:
        interrupts = getattr(task, "interrupts", None) or ()
        for intr in interrupts:
            val = getattr(intr, "value", None)
            if isinstance(val, dict):
                return val
    return None


def _stream_graph_run(
    chatbot: Any,
    graph_input: Any,
    config: dict[str, Any],
    edited_sql: str | None = None,
):
    async def generate():
        started_tool_ids: set[str] = set()
        tool_call_buffers: dict[int, dict[str, str]] = {}

        try:
            async for message, metadata in chatbot.astream(
                graph_input,
                config=config,
                stream_mode="messages",
            ):
                node_name = metadata.get("langgraph_node")

                if node_name == "chat_node":
                    for chunk in getattr(message, "tool_call_chunks", None) or []:
                        idx = int(chunk.get("index") or 0)
                        entry = tool_call_buffers.setdefault(
                            idx,
                            {"id": "", "name": "", "args": ""},
                        )
                        if chunk.get("id"):
                            entry["id"] = str(chunk["id"])
                        if chunk.get("name"):
                            entry["name"] = str(chunk["name"])
                        if chunk.get("args"):
                            entry["args"] += str(chunk["args"])

                        tc_id = entry["id"] or f"tool_{idx}"
                        if entry["name"] and tc_id not in started_tool_ids:
                            started_tool_ids.add(tc_id)
                            payload = {
                                "id": tc_id,
                                "name": entry["name"],
                            }
                            yield f"event: tool_start\ndata: {json.dumps(payload)}\n\n"

                    for tc in getattr(message, "tool_calls", None) or []:
                        tc_id = str(tc.get("id") or "")
                        tc_name = str(tc.get("name") or "")
                        if tc_name and tc_id and tc_id not in started_tool_ids:
                            started_tool_ids.add(tc_id)
                            payload = {
                                "id": tc_id,
                                "name": tc_name,
                                "args": tc.get("args") or {},
                            }
                            yield f"event: tool_start\ndata: {json.dumps(payload)}\n\n"

                    text_piece = _extract_content_text(getattr(message, "content", ""))
                    if text_piece:
                        yield f"data: {json.dumps({'content': text_piece})}\n\n"

                elif node_name in ("tools", "sql_approval") and getattr(message, "type", "") == "tool":
                    tool_name = str(getattr(message, "name", "") or "tool")
                    tool_call_id = str(getattr(message, "tool_call_id", "") or "")
                    parsed = _parse_json_maybe(getattr(message, "content", ""))
                    tool_status, summary = _summarize_tool_output(tool_name, parsed)

                    parsed_args: dict[str, Any] | None = None
                    for buf in tool_call_buffers.values():
                        if buf.get("id") == tool_call_id and buf.get("args"):
                            try:
                                candidate = json.loads(buf["args"])
                                if isinstance(candidate, dict):
                                    parsed_args = candidate
                            except json.JSONDecodeError:
                                pass
                            break

                    if parsed_args is None and tool_name == "execute_readonly_sql" and edited_sql:
                        parsed_args = {"sql": edited_sql}

                    end_payload: dict[str, Any] = {
                        "id": tool_call_id,
                        "name": tool_name,
                        "status": tool_status,
                        "summary": summary,
                    }
                    if parsed_args:
                        end_payload["args"] = parsed_args

                    yield f"event: tool_end\ndata: {json.dumps(end_payload)}\n\n"

                    if isinstance(parsed, dict) and parsed.get("__type") == "chart":
                        yield f"event: chart\ndata: {json.dumps(parsed)}\n\n"
                    elif isinstance(parsed, dict) and parsed.get("__type") == "report":
                        yield f"event: report_ready\ndata: {json.dumps(parsed)}\n\n"

            # Check if execution paused on a LangGraph HITL interrupt
            if hasattr(chatbot, "aget_state"):
                state_snapshot = await chatbot.aget_state(config)
                pending_intr = _extract_pending_interrupt(state_snapshot)
                if pending_intr is not None:
                    yield f"event: interrupt\ndata: {json.dumps(pending_intr)}\n\n"

            yield "data: [DONE]\n\n"

        except Exception as e:
            error = json.dumps({"error": str(e)})
            yield f"event: error\ndata: {error}\n\n"

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/")
async def chat(request: ChatRequest, http_request: Request):
    try:
        get_engine_for_connection(request.connection_id)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(e),
        ) from e

    chatbot = http_request.app.state.chatbot
    config = {
        "configurable": {
            "thread_id": request.thread_id,
            "connection_id": request.connection_id,
            "require_sql_approval": request.require_sql_approval,
        },
        "recursion_limit": 15,
    }
    initial_state = {
        "messages": [
            HumanMessage(content=request.query),
        ]
    }
    return _stream_graph_run(chatbot, initial_state, config)


@router.post("/resume")
async def resume_chat(request: ResumeChatRequest, http_request: Request):
    try:
        get_engine_for_connection(request.connection_id)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(e),
        ) from e

    chatbot = http_request.app.state.chatbot
    config = {
        "configurable": {
            "thread_id": request.thread_id,
            "connection_id": request.connection_id,
            "require_sql_approval": request.require_sql_approval,
        },
        "recursion_limit": 15,
    }

    resume_payload: dict[str, Any] = {"action": request.action}
    if request.edited_sql is not None:
        resume_payload["edited_sql"] = request.edited_sql
    if request.feedback is not None:
        resume_payload["feedback"] = request.feedback

    return _stream_graph_run(
        chatbot,
        Command(resume=resume_payload),
        config,
        edited_sql=request.edited_sql if request.action == "edit" else None,
    )


@router.get("/chat-history/{thread_id}")
async def get_chatHistory(thread_id: str, http_request: Request):
    chatbot = http_request.app.state.chatbot

    config = {
        "configurable": {
            "thread_id": thread_id,
        }
    }

    try:
        state_snapshot = await chatbot.aget_state(config)

        if not state_snapshot.values:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Conversation not found",
            )

        raw_messages = state_snapshot.values.get("messages", [])
        formatted_messages: list[dict[str, Any]] = []

        pending_tools: list[dict[str, Any]] = []
        pending_charts: list[dict[str, Any]] = []
        pending_reports: list[dict[str, Any]] = []
        tool_args_by_id: dict[str, dict[str, Any]] = {}
        last_ai_tool_calls: list[dict[str, Any]] = []

        for message in raw_messages:
            msg_type = getattr(message, "type", "")

            if msg_type == "human":
                pending_tools = []
                pending_charts = []
                pending_reports = []
                tool_args_by_id = {}
                last_ai_tool_calls = []
                formatted_messages.append(
                    {
                        "id": str(message.id),
                        "role": "user",
                        "content": _extract_content_text(message.content),
                    }
                )
            elif msg_type == "ai":
                tcs = getattr(message, "tool_calls", None) or []
                last_ai_tool_calls = list(tcs)
                for tc in tcs:
                    tc_id = str(tc.get("id") or "")
                    if tc_id:
                        tool_args_by_id[tc_id] = tc.get("args") or {}

                content_text = _extract_content_text(message.content)
                if content_text:
                    entry: dict[str, Any] = {
                        "id": str(message.id),
                        "role": "assistant",
                        "content": content_text,
                    }
                    if pending_tools:
                        entry["toolSteps"] = pending_tools
                    if pending_charts:
                        entry["charts"] = pending_charts
                    if pending_reports:
                        entry["reports"] = pending_reports

                    formatted_messages.append(entry)
                    pending_tools = []
                    pending_charts = []
                    pending_reports = []
                    last_ai_tool_calls = []
            elif msg_type == "tool":
                tool_name = str(getattr(message, "name", "") or "tool")
                tool_call_id = str(getattr(message, "tool_call_id", "") or "")
                parsed = _parse_json_maybe(getattr(message, "content", ""))
                tool_status, summary = _summarize_tool_output(tool_name, parsed)

                step: dict[str, Any] = {
                    "id": tool_call_id or str(message.id),
                    "name": tool_name,
                    "status": "error" if tool_status == "error" else "done",
                    "summary": summary,
                }
                if tool_call_id in tool_args_by_id:
                    step["args"] = tool_args_by_id[tool_call_id]
                pending_tools.append(step)

                if isinstance(parsed, dict) and parsed.get("__type") == "chart":
                    pending_charts.append(parsed)
                elif isinstance(parsed, dict) and parsed.get("__type") == "report":
                    pending_reports.append(parsed)

        pending_intr = _extract_pending_interrupt(state_snapshot)
        if pending_intr is not None:
            completed_ids = {t["id"] for t in pending_tools}
            for tc in last_ai_tool_calls:
                tc_id = str(tc.get("id") or "")
                if tc_id and tc_id not in completed_ids:
                    pending_tools.append(
                        {
                            "id": tc_id,
                            "name": str(tc.get("name") or "execute_readonly_sql"),
                            "args": tc.get("args") or {},
                            "status": "running",
                            "summary": "Awaiting your SQL approval",
                        }
                    )

            formatted_messages.append(
                {
                    "id": f"pending-{thread_id}",
                    "role": "assistant",
                    "content": "",
                    "status": "awaiting_approval",
                    "toolSteps": pending_tools,
                    "charts": pending_charts,
                    "reports": pending_reports,
                    "pendingInterrupt": pending_intr,
                }
            )

        return {
            "thread_id": thread_id,
            "messages": formatted_messages,
        }

    except HTTPException:
        raise

    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve conversation messages",
        ) from e
