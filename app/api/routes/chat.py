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
        if tool_name == "build_report":
            report = parsed.get("report") or {}
            return "ok", f"Generated report: {report.get('filename', 'report.docx')}"
        if tool_name == "build_visualization":
            chart = parsed.get("chart") or {}
            return "ok", f"Generated {chart.get('type', 'bar')} chart: {chart.get('title', 'Chart')}"
        if tool_name == "list_tables":
            tables = parsed.get("tables") or []
            return "ok", f"Found {len(tables)} table(s)"
        if tool_name == "get_table_schema":
            tables = parsed.get("tables") or []
            names = ", ".join(str(t.get("table", "")) for t in tables[:4])
            suffix = "..." if len(tables) > 4 else ""
            return "ok", f"Inspected {len(tables)} table(s): {names}{suffix}"
        if tool_name in ("execute_readonly_sql", "ask_database"):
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
    """Recursively locate an active HITL interrupt across parent and subgraph tasks."""
    tasks = getattr(state_snapshot, "tasks", None) or ()
    for task in tasks:
        interrupts = getattr(task, "interrupts", None) or ()
        for intr in interrupts:
            val = getattr(intr, "value", None)
            if isinstance(val, dict):
                return val
        sub_state = getattr(task, "state", None)
        if sub_state is not None:
            nested = _extract_pending_interrupt(sub_state)
            if nested is not None:
                return nested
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
        sub_state: dict[str, Any] = {
            "tool_call_id": "sql_call",
            "retry_count": 0,
            "sql_query": edited_sql or "",
        }
        rep_state: dict[str, Any] = {
            "tool_call_id": "rep_call",
            "retry_count": 0,
            "sql_preview": edited_sql or "",
        }
        viz_state: dict[str, Any] = {
            "tool_call_id": "viz_call",
        }

        try:
            async for namespace, mode, chunk in chatbot.astream(
                graph_input,
                config=config,
                stream_mode=["messages", "updates"],
                subgraphs=True,
            ):
                is_parent = len(namespace) == 0
                ns_head = str(namespace[0]) if namespace else ""
                is_sql_subgraph = ns_head.startswith("sql_agent")
                is_report_subgraph = ns_head.startswith("report_agent")
                is_viz_subgraph = ns_head.startswith("visualization_agent")

                if mode == "messages":
                    message, metadata = chunk
                    node_name = metadata.get("langgraph_node")

                    if is_parent and node_name == "chat_node":
                        for tc_chunk in getattr(message, "tool_call_chunks", None) or []:
                            idx = int(tc_chunk.get("index") or 0)
                            entry = tool_call_buffers.setdefault(
                                idx,
                                {"id": "", "name": "", "args": ""},
                            )
                            if tc_chunk.get("id"):
                                entry["id"] = str(tc_chunk["id"])
                            if tc_chunk.get("name"):
                                entry["name"] = str(tc_chunk["name"])
                            if tc_chunk.get("args"):
                                entry["args"] += str(tc_chunk["args"])

                            tc_id = entry["id"] or f"tool_{idx}"
                            if (
                                entry["name"]
                                and entry["name"] not in {"ask_database", "build_report", "build_visualization"}
                                and tc_id not in started_tool_ids
                            ):
                                started_tool_ids.add(tc_id)
                                yield (
                                    f"event: tool_start\ndata: {json.dumps({'id': tc_id, 'name': entry['name']})}\n\n"
                                )

                        for tc in getattr(message, "tool_calls", None) or []:
                            tc_id = str(tc.get("id") or "")
                            tc_name = str(tc.get("name") or "")
                            if (
                                tc_name
                                and tc_name not in {"ask_database", "build_report", "build_visualization"}
                                and tc_id
                                and tc_id not in started_tool_ids
                            ):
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

                    elif is_parent and node_name == "tools" and getattr(message, "type", "") == "tool":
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

                elif mode == "updates" and is_sql_subgraph and isinstance(chunk, dict):
                    if "discover_schema" in chunk:
                        upd = chunk["discover_schema"] or {}
                        sub_state["tool_call_id"] = str(upd.get("tool_call_id") or sub_state["tool_call_id"])
                        sub_state["retry_count"] = int(upd.get("retry_count") or 0)
                        tables = upd.get("tables") or []
                        schema_step_id = f"{sub_state['tool_call_id']}:schema"
                        yield (
                            f"event: tool_start\ndata: {json.dumps({'id': schema_step_id, 'name': 'get_table_schema'})}\n\n"
                        )
                        preview = ", ".join(str(t) for t in tables[:4])
                        suffix = "..." if len(tables) > 4 else ""
                        yield (
                            f"event: tool_end\ndata: {json.dumps({'id': schema_step_id, 'name': 'get_table_schema', 'status': 'ok', 'summary': f'Inspected {len(tables)} table(s): {preview}{suffix}'})}\n\n"
                        )

                    if "draft_sql" in chunk:
                        upd = chunk["draft_sql"] or {}
                        sql_q = str(upd.get("sql_query") or "")
                        sub_state["sql_query"] = sql_q
                        step_id = f"{sub_state['tool_call_id']}:r{sub_state['retry_count']}"
                        if step_id not in started_tool_ids:
                            started_tool_ids.add(step_id)
                            yield (
                                f"event: tool_start\ndata: {json.dumps({'id': step_id, 'name': 'execute_readonly_sql', 'args': {'sql': sql_q}})}\n\n"
                            )

                    if "sql_approval_node" in chunk:
                        upd = chunk["sql_approval_node"] or {}
                        if "sql_query" in upd:
                            sub_state["sql_query"] = str(upd["sql_query"])
                        if "retry_count" in upd:
                            old_step_id = f"{sub_state['tool_call_id']}:r{sub_state['retry_count']}"
                            sub_state["retry_count"] = int(upd["retry_count"])
                            yield (
                                f"event: tool_end\ndata: {json.dumps({'id': old_step_id, 'name': 'execute_readonly_sql', 'status': 'error', 'summary': str(upd.get('sql_error') or 'Rejected — revising query'), 'args': {'sql': sub_state['sql_query']}})}\n\n"
                            )
                        elif "messages" in upd and upd["messages"]:
                            step_id = f"{sub_state['tool_call_id']}:r{sub_state['retry_count']}"
                            parsed = _parse_json_maybe(upd["messages"][-1].content)
                            tool_status, summary = _summarize_tool_output("execute_readonly_sql", parsed)
                            yield (
                                f"event: tool_end\ndata: {json.dumps({'id': step_id, 'name': 'execute_readonly_sql', 'status': tool_status, 'summary': summary, 'args': {'sql': sub_state['sql_query']}})}\n\n"
                            )

                    if "execute_sql" in chunk:
                        upd = chunk["execute_sql"] or {}
                        step_id = f"{sub_state['tool_call_id']}:r{sub_state['retry_count']}"
                        if "sql_error" in upd and "messages" not in upd:
                            sub_state["retry_count"] = int(upd.get("retry_count") or (sub_state["retry_count"] + 1))
                            err_summary = f"SQL error (retrying {sub_state['retry_count']}/3): {str(upd['sql_error'])[:140]}"
                            yield (
                                f"event: tool_end\ndata: {json.dumps({'id': step_id, 'name': 'execute_readonly_sql', 'status': 'error', 'summary': err_summary, 'args': {'sql': sub_state['sql_query']}})}\n\n"
                            )
                        elif "messages" in upd and upd["messages"]:
                            parsed = _parse_json_maybe(upd["messages"][-1].content)
                            tool_status, summary = _summarize_tool_output("execute_readonly_sql", parsed)
                            sql_used = (
                                parsed.get("sql")
                                if isinstance(parsed, dict) and parsed.get("sql")
                                else sub_state["sql_query"]
                            )
                            yield (
                                f"event: tool_end\ndata: {json.dumps({'id': step_id, 'name': 'execute_readonly_sql', 'status': tool_status, 'summary': summary, 'args': {'sql': sql_used}})}\n\n"
                            )

                elif mode == "updates" and is_report_subgraph and isinstance(chunk, dict):
                    if "plan_report" in chunk:
                        upd = chunk["plan_report"] or {}
                        rep_state["tool_call_id"] = str(upd.get("tool_call_id") or rep_state["tool_call_id"])
                        rep_state["retry_count"] = int(upd.get("retry_count") or 0)
                        planned = upd.get("planned_queries") or []
                        plan_step_id = f"{rep_state['tool_call_id']}:plan:r{rep_state['retry_count']}"
                        sql_step_id = f"{rep_state['tool_call_id']}:sql:r{rep_state['retry_count']}"
                        combined_sql = "\n\n".join(
                            f"-- {q.get('purpose', '')}\n{q.get('sql', '')}" for q in planned
                        )
                        rep_state["sql_preview"] = combined_sql
                        yield (
                            f"event: tool_start\ndata: {json.dumps({'id': plan_step_id, 'name': 'get_table_schema'})}\n\n"
                        )
                        yield (
                            f"event: tool_end\ndata: {json.dumps({'id': plan_step_id, 'name': 'get_table_schema', 'status': 'ok', 'summary': f'Planned {len(planned)} report query(s)'})}\n\n"
                        )
                        if sql_step_id not in started_tool_ids:
                            started_tool_ids.add(sql_step_id)
                            yield (
                                f"event: tool_start\ndata: {json.dumps({'id': sql_step_id, 'name': 'execute_readonly_sql', 'args': {'sql': combined_sql}})}\n\n"
                            )

                    if "report_sql_approval" in chunk:
                        upd = chunk["report_sql_approval"] or {}
                        if "planned_queries" in upd:
                            planned = upd["planned_queries"] or []
                            rep_state["sql_preview"] = "\n\n".join(
                                f"-- {q.get('purpose', '')}\n{q.get('sql', '')}" for q in planned
                            )
                        if "retry_count" in upd:
                            old_sql_id = f"{rep_state['tool_call_id']}:sql:r{rep_state['retry_count']}"
                            rep_state["retry_count"] = int(upd["retry_count"])
                            yield (
                                f"event: tool_end\ndata: {json.dumps({'id': old_sql_id, 'name': 'execute_readonly_sql', 'status': 'error', 'summary': str(upd.get('feedback') or 'Rejected — revising report queries')})}\n\n"
                            )
                        elif "messages" in upd and upd["messages"]:
                            sql_step_id = f"{rep_state['tool_call_id']}:sql:r{rep_state['retry_count']}"
                            parsed = _parse_json_maybe(upd["messages"][-1].content)
                            tool_status, summary = _summarize_tool_output("build_report", parsed)
                            yield (
                                f"event: tool_end\ndata: {json.dumps({'id': sql_step_id, 'name': 'execute_readonly_sql', 'status': tool_status, 'summary': summary})}\n\n"
                            )

                    if "gather_data_and_charts" in chunk:
                        upd = chunk["gather_data_and_charts"] or {}
                        results = upd.get("query_results") or []
                        charts = upd.get("charts") or []
                        sql_step_id = f"{rep_state['tool_call_id']}:sql:r{rep_state['retry_count']}"
                        ok_count = sum(
                            1
                            for r in results
                            if isinstance(r.get("result"), dict) and not r["result"].get("error")
                        )
                        combined_sql = "\n\n".join(
                            f"-- {r.get('purpose', '')}\n{r.get('sql', '')}" for r in results
                        ) or rep_state["sql_preview"]
                        yield (
                            f"event: tool_end\ndata: {json.dumps({'id': sql_step_id, 'name': 'execute_readonly_sql', 'status': 'ok' if ok_count else 'error', 'summary': f'Executed {ok_count}/{len(results)} report query(s)', 'args': {'sql': combined_sql}})}\n\n"
                        )
                        for chart in charts:
                            yield f"event: chart\ndata: {json.dumps(chart)}\n\n"

                        docx_step_id = f"{rep_state['tool_call_id']}:docx"
                        if docx_step_id not in started_tool_ids:
                            started_tool_ids.add(docx_step_id)
                            yield (
                                f"event: tool_start\ndata: {json.dumps({'id': docx_step_id, 'name': 'generate_report'})}\n\n"
                            )

                    if "render_docx" in chunk:
                        upd = chunk["render_docx"] or {}
                        docx_step_id = f"{rep_state['tool_call_id']}:docx"
                        msgs = upd.get("messages") or []
                        if msgs:
                            parsed = _parse_json_maybe(msgs[-1].content)
                            tool_status, summary = _summarize_tool_output("build_report", parsed)
                            yield (
                                f"event: tool_end\ndata: {json.dumps({'id': docx_step_id, 'name': 'generate_report', 'status': tool_status, 'summary': summary})}\n\n"
                            )
                            if isinstance(parsed, dict) and isinstance(parsed.get("report"), dict):
                                yield f"event: report_ready\ndata: {json.dumps(parsed['report'])}\n\n"

                elif mode == "updates" and is_viz_subgraph and isinstance(chunk, dict):
                    if "choose_chart_type" in chunk:
                        upd = chunk["choose_chart_type"] or {}
                        viz_state["tool_call_id"] = str(upd.get("tool_call_id") or viz_state["tool_call_id"])
                        viz_step_id = f"{viz_state['tool_call_id']}:viz"
                        if viz_step_id not in started_tool_ids:
                            started_tool_ids.add(viz_step_id)
                            yield (
                                f"event: tool_start\ndata: {json.dumps({'id': viz_step_id, 'name': 'generate_chart'})}\n\n"
                            )

                    if "shape_series_data" in chunk:
                        upd = chunk["shape_series_data"] or {}
                        msgs = upd.get("messages") or []
                        if msgs:
                            viz_step_id = f"{viz_state['tool_call_id']}:viz"
                            parsed = _parse_json_maybe(msgs[-1].content)
                            tool_status, summary = _summarize_tool_output("build_visualization", parsed)
                            yield (
                                f"event: tool_end\ndata: {json.dumps({'id': viz_step_id, 'name': 'generate_chart', 'status': tool_status, 'summary': summary})}\n\n"
                            )

                    if "validate_and_emit_chart" in chunk:
                        upd = chunk["validate_and_emit_chart"] or {}
                        viz_step_id = f"{viz_state['tool_call_id']}:viz"
                        msgs = upd.get("messages") or []
                        if msgs:
                            parsed = _parse_json_maybe(msgs[-1].content)
                            tool_status, summary = _summarize_tool_output("build_visualization", parsed)
                            yield (
                                f"event: tool_end\ndata: {json.dumps({'id': viz_step_id, 'name': 'generate_chart', 'status': tool_status, 'summary': summary})}\n\n"
                            )
                            if isinstance(parsed, dict) and isinstance(parsed.get("chart"), dict):
                                yield f"event: chart\ndata: {json.dumps(parsed['chart'])}\n\n"

            if hasattr(chatbot, "aget_state"):
                state_snapshot = await chatbot.aget_state(config, subgraphs=True)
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
        },
        "recursion_limit": 15,
    }

    resume_payload: dict[str, Any] = {"action": request.action}
    if request.edited_sql is not None:
        resume_payload["edited_sql"] = request.edited_sql
    if request.edited_queries is not None:
        resume_payload["edited_queries"] = request.edited_queries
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
        state_snapshot = await chatbot.aget_state(config, subgraphs=True)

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

        for message in raw_messages:
            msg_type = getattr(message, "type", "")

            if msg_type == "human":
                pending_tools = []
                pending_charts = []
                pending_reports = []
                tool_args_by_id = {}
                formatted_messages.append(
                    {
                        "id": str(message.id),
                        "role": "user",
                        "content": _extract_content_text(message.content),
                    }
                )
            elif msg_type == "ai":
                for tc in getattr(message, "tool_calls", None) or []:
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
            elif msg_type == "tool":
                tool_name = str(getattr(message, "name", "") or "tool")
                tool_call_id = str(getattr(message, "tool_call_id", "") or "")
                parsed = _parse_json_maybe(getattr(message, "content", ""))
                tool_status, summary = _summarize_tool_output(tool_name, parsed)

                if tool_name == "build_report" and isinstance(parsed, dict):
                    sql_list = parsed.get("sql_queries") or []
                    if sql_list:
                        pending_tools.append(
                            {
                                "id": f"{tool_call_id or message.id}:sql",
                                "name": "execute_readonly_sql",
                                "status": "done",
                                "summary": f"Executed {parsed.get('query_count', len(sql_list))} report query(s)",
                                "args": {"sql": "\n\n".join(str(s) for s in sql_list)},
                            }
                        )
                    pending_tools.append(
                        {
                            "id": tool_call_id or str(message.id),
                            "name": "generate_report",
                            "status": "error" if tool_status == "error" else "done",
                            "summary": summary,
                        }
                    )
                    for ch in parsed.get("charts") or []:
                        if isinstance(ch, dict):
                            pending_charts.append(ch)
                    if isinstance(parsed.get("report"), dict):
                        pending_reports.append(parsed["report"])
                    continue

                if tool_name == "build_visualization" and isinstance(parsed, dict):
                    pending_tools.append(
                        {
                            "id": tool_call_id or str(message.id),
                            "name": "generate_chart",
                            "status": "error" if tool_status == "error" else "done",
                            "summary": summary,
                        }
                    )
                    if isinstance(parsed.get("chart"), dict):
                        pending_charts.append(parsed["chart"])
                    continue

                display_name = "execute_readonly_sql" if tool_name == "ask_database" else tool_name
                step_args: dict[str, Any] | None = None
                if tool_name == "ask_database" and isinstance(parsed, dict) and parsed.get("sql"):
                    step_args = {"sql": parsed["sql"]}
                elif tool_call_id in tool_args_by_id:
                    step_args = tool_args_by_id[tool_call_id]

                step: dict[str, Any] = {
                    "id": tool_call_id or str(message.id),
                    "name": display_name,
                    "status": "error" if tool_status == "error" else "done",
                    "summary": summary,
                }
                if step_args:
                    step["args"] = step_args
                pending_tools.append(step)

                if isinstance(parsed, dict) and parsed.get("__type") == "chart":
                    pending_charts.append(parsed)
                elif isinstance(parsed, dict) and parsed.get("__type") == "report":
                    pending_reports.append(parsed)

        pending_intr = _extract_pending_interrupt(state_snapshot)
        if pending_intr is not None:
            for tc in pending_intr.get("tool_calls") or []:
                pending_tools.append(
                    {
                        "id": str(tc.get("id") or "sql_call"),
                        "name": "execute_readonly_sql",
                        "args": {"sql": str(tc.get("sql") or "")},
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
