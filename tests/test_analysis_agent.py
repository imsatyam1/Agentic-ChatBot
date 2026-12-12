import asyncio
import json
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from docx import Document
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command

from app.agent.graph import create_graph
from app.agent.tools import (
    LOCAL_ANALYSIS_TOOLS,
    build_local_fallback_sql_tools,
    calculator,
    generate_chart,
    generate_report,
)
from app.database.registry import (
    BUILTIN_SAMPLE_ID,
    build_dsn,
    create_connection,
    delete_connection,
    execute_readonly_sql_for_connection,
    get_table_schema_for_connection,
    list_connections,
    list_tables_for_connection,
)
from app.database.seed_sample import ensure_sample_database
from app.database.sql_validator import SqlValidationError, validate_readonly_sql
from app.main import app
from app.services.report_service import resolve_report_path


def test_sql_validator_allows_select_and_with():
    assert validate_readonly_sql("SELECT * FROM orders;") == "SELECT * FROM orders"
    cte = "/* comment */ WITH top_c AS (SELECT 1 AS x) SELECT * FROM top_c"
    assert validate_readonly_sql(cte).startswith("/* comment */ WITH")


@pytest.mark.parametrize(
    "bad_sql",
    [
        "",
        "   ",
        "DROP TABLE orders",
        "DELETE FROM orders WHERE order_id = 1",
        "UPDATE orders SET status = 'x'",
        "INSERT INTO orders VALUES (1, 1, '2026-01-01', 'ok', 0)",
        "SELECT * FROM orders; DROP TABLE orders",
        "PRAGMA table_info(orders)",
        "WITH x AS (SELECT 1) DELETE FROM orders",
        "SELECT ';DROP' FROM orders; SELECT 1",
    ],
)
def test_sql_validator_blocks_unsafe_queries(bad_sql: str):
    with pytest.raises(SqlValidationError):
        validate_readonly_sql(bad_sql)


def test_sample_db_inspection_and_readonly_query():
    ensure_sample_database()
    tables = list_tables_for_connection(BUILTIN_SAMPLE_ID)
    assert {"customers", "products", "orders", "order_items"}.issubset(set(tables))

    schema = get_table_schema_for_connection(BUILTIN_SAMPLE_ID, ["orders", "nonexistent"])
    assert schema["dialect"] == "sqlite"
    assert schema["tables"][0]["table"] == "orders"
    assert schema["missing_tables"] == ["nonexistent"]

    res = execute_readonly_sql_for_connection(
        BUILTIN_SAMPLE_ID,
        "SELECT status, COUNT(*) AS cnt FROM orders GROUP BY status ORDER BY cnt DESC",
    )
    assert "error" not in res
    assert res["columns"] == ["status", "cnt"]
    assert res["row_count"] >= 2

    err_res = execute_readonly_sql_for_connection(
        BUILTIN_SAMPLE_ID,
        "SELECT missing_col FROM orders",
    )
    assert "error" in err_res
    assert "hint" in err_res


def test_connection_registry_lifecycle(tmp_path: Path):
    custom_db = tmp_path / "custom_biz.db"
    ensure_sample_database(custom_db)

    dsn, host_label = build_dsn(db_type="sqlite", file_path=str(custom_db))
    assert host_label == "custom_biz.db"

    created = create_connection("Test SQLite", "sqlite", dsn, host_label)
    conn_id = created["id"]
    try:
        ids = {c["id"] for c in list_connections()}
        assert conn_id in ids
        assert "orders" in list_tables_for_connection(conn_id)
    finally:
        assert delete_connection(conn_id) is True


def test_chart_calculator_and_docx_report_tools():
    calc = calculator.invoke({"first_num": 100.0, "second_num": 125.0, "operation": "pct_change"})
    assert calc["result"] == 25.0

    chart = generate_chart.invoke(
        {
            "chart_type": "bar",
            "title": "Revenue by Region",
            "x_key": "region",
            "series": [{"key": "revenue", "label": "Revenue"}],
            "data": [{"region": "NA", "revenue": 5000}, {"region": "EU", "revenue": 3200}],
            "value_format": "currency",
        }
    )
    assert chart["__type"] == "chart"
    assert chart["type"] == "bar"
    assert len(chart["data"]) == 2

    report_meta = generate_report.invoke(
        {
            "title": "Q1 Analytics Summary",
            "executive_summary": "Revenue grew 25% across Enterprise accounts.",
            "kpis": [{"label": "Total Revenue", "value": "$8,200", "delta": "+25%"}],
            "sections": [{"heading": "Highlights", "body": "Strong growth.", "bullets": ["Enterprise +30%"]}],
            "tables": [{"title": "Regions", "columns": ["Region", "Revenue"], "rows": [["NA", 5000]]}],
            "sql_queries": ["SELECT region, SUM(total) FROM orders GROUP BY region"],
        },
        config={"configurable": {"thread_id": "t-test", "connection_id": BUILTIN_SAMPLE_ID}},
    )
    assert report_meta["__type"] == "report"
    report_path = resolve_report_path(report_meta["report_id"])
    doc = Document(str(report_path))
    full_text = "\n".join(p.text for p in doc.paragraphs)
    assert "Q1 Analytics Summary" in full_text
    assert "Revenue grew 25%" in full_text
    report_path.unlink(missing_ok=True)


def test_langgraph_tool_loop_auto_run():
    tools = [*build_local_fallback_sql_tools(), *LOCAL_ANALYSIS_TOOLS]
    call_idx = 0

    async def fake_ainvoke(_messages):
        nonlocal call_idx
        call_idx += 1
        if call_idx == 1:
            return AIMessage(
                content="",
                tool_calls=[
                    {"name": "list_tables", "args": {}, "id": "tc_1", "type": "tool_call"}
                ],
            )
        if call_idx == 2:
            return AIMessage(
                content="",
                tool_calls=[
                    {
                        "name": "execute_readonly_sql",
                        "args": {"sql": "SELECT COUNT(*) AS total_orders FROM orders"},
                        "id": "tc_2",
                        "type": "tool_call",
                    }
                ],
            )
        return AIMessage(content="There are 32 orders in total.")

    fake_bound_llm = AsyncMock()
    fake_bound_llm.ainvoke = fake_ainvoke
    fake_llm = MagicMock()
    fake_llm.bind_tools.return_value = fake_bound_llm

    with patch("app.agent.graph.llm", fake_llm):
        bot = create_graph(InMemorySaver(), tools)
        result = asyncio.run(
            bot.ainvoke(
                {"messages": [HumanMessage(content="How many orders exist?")]},
                config={
                    "configurable": {
                        "thread_id": "loop-auto",
                        "connection_id": BUILTIN_SAMPLE_ID,
                        "require_sql_approval": False,
                    }
                },
            )
        )

    assert result["messages"][-1].content == "There are 32 orders in total."


def test_hitl_sql_approval_edit_and_reject():
    tools = [*build_local_fallback_sql_tools(), *LOCAL_ANALYSIS_TOOLS]
    call_idx = 0

    async def fake_ainvoke(messages):
        nonlocal call_idx
        call_idx += 1
        if call_idx == 1:
            return AIMessage(
                content="",
                tool_calls=[
                    {
                        "name": "execute_readonly_sql",
                        "args": {"sql": "SELECT COUNT(*) AS cnt FROM orders"},
                        "id": "tc_sql_1",
                        "type": "tool_call",
                    }
                ],
            )
        if call_idx == 2:
            # Should receive rejection ToolMessage first
            last_tool = messages[-1]
            assert "status" in last_tool.content
            return AIMessage(
                content="",
                tool_calls=[
                    {
                        "name": "execute_readonly_sql",
                        "args": {"sql": "SELECT COUNT(*) AS cnt FROM orders WHERE status = 'completed'"},
                        "id": "tc_sql_2",
                        "type": "tool_call",
                    }
                ],
            )
        last_tool = messages[-1]
        data = json.loads(last_tool.content)
        return AIMessage(content=f"Count is {data['rows'][0]['cnt']}.")

    fake_bound_llm = AsyncMock()
    fake_bound_llm.ainvoke = fake_ainvoke
    fake_llm = MagicMock()
    fake_llm.bind_tools.return_value = fake_bound_llm

    async def run_hitl_flow():
        bot = create_graph(InMemorySaver(), tools)
        cfg = {
            "configurable": {
                "thread_id": "hitl-1",
                "connection_id": BUILTIN_SAMPLE_ID,
                "require_sql_approval": True,
            }
        }

        # 1) Initial invoke pauses before SQL execution
        await bot.ainvoke({"messages": [HumanMessage(content="Count orders")]}, config=cfg)
        state1 = await bot.aget_state(cfg)
        assert state1.tasks and state1.tasks[0].interrupts
        assert state1.tasks[0].interrupts[0].value["type"] == "sql_approval"

        # 2) Reject with feedback -> chat_node proposes filtered query -> pauses again
        await bot.ainvoke(
            Command(resume={"action": "reject", "feedback": "filter by status = 'completed'"}),
            config=cfg,
        )
        state2 = await bot.aget_state(cfg)
        assert state2.tasks and state2.tasks[0].interrupts

        # 3) Edit SQL and execute -> returns edited query count (29 completed? Let's verify dynamic result)
        final_res = await bot.ainvoke(
            Command(
                resume={
                    "action": "edit",
                    "edited_sql": "SELECT COUNT(*) AS cnt FROM orders WHERE status = 'cancelled'",
                }
            ),
            config=cfg,
        )
        return final_res["messages"][-1].content

    with patch("app.agent.graph.llm", fake_llm):
        final_answer = asyncio.run(run_hitl_flow())

    assert final_answer == "Count is 2."


def test_fastapi_mcp_routes_and_sse_streaming():
    with TestClient(app) as client:
        health_res = client.get("/health")
        assert health_res.status_code == 200
        assert health_res.json()["status"] == "healthy"

        conns_res = client.get("/api/v1/connections/")
        assert conns_res.status_code == 200
        assert any(c["id"] == "sample" for c in conns_res.json()["connections"])

        schema_res = client.get("/api/v1/connections/sample/schema")
        assert schema_res.status_code == 200
        assert schema_res.json()["dialect"] == "sqlite"
        assert any(t["table"] == "orders" for t in schema_res.json()["tables"])

        async def fake_astream(_input_state, config=None, stream_mode=None):
            yield AIMessage(
                content="",
                tool_calls=[
                    {
                        "id": "call_sql",
                        "name": "execute_readonly_sql",
                        "args": {"sql": "SELECT 1"},
                    }
                ],
            ), {"langgraph_node": "chat_node"}
            yield ToolMessage(
                content=json.dumps(
                    {
                        "columns": ["x"],
                        "rows": [{"x": 1}],
                        "row_count": 1,
                        "execution_ms": 1.2,
                    }
                ),
                name="execute_readonly_sql",
                tool_call_id="call_sql",
            ), {"langgraph_node": "tools"}
            yield AIMessage(content="Done!"), {"langgraph_node": "chat_node"}

        fake_snapshot = MagicMock()
        fake_snapshot.tasks = []

        with (
            patch.object(app.state.chatbot, "astream", side_effect=fake_astream),
            patch.object(app.state.chatbot, "aget_state", AsyncMock(return_value=fake_snapshot)),
        ):
            with client.stream(
                "POST",
                "/api/v1/chat/",
                json={
                    "query": "Test",
                    "thread_id": "sse-1",
                    "connection_id": "sample",
                    "require_sql_approval": False,
                },
            ) as stream_res:
                assert stream_res.status_code == 200
                body = "".join(stream_res.iter_text())
                assert "event: tool_start" in body
                assert "event: tool_end" in body
                assert '"content": "Done!"' in body
                assert "data: [DONE]" in body
