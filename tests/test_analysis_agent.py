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
from app.agent.report_subgraph import PlannedReportQuery, ReportContentDraft, ReportPlan
from app.agent.sql_subgraph import SqlDraft
from app.agent.tools import (
    ReportKpiItem,
    ReportSectionItem,
    ReportTableItem,
    build_local_fallback_sql_tools,
    calculator,
    generate_chart,
    generate_report,
)
from app.agent.visualization_subgraph import ChartPlan, ChartSeriesDraft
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


def test_sql_subgraph_hitl_self_correction_and_state_isolation():
    sql_tools = build_local_fallback_sql_tools()
    parent_calls = 0
    draft_calls = 0

    async def fake_parent_ainvoke(messages):
        nonlocal parent_calls
        parent_calls += 1
        if parent_calls == 1:
            return AIMessage(
                content="",
                tool_calls=[
                    {
                        "name": "ask_database",
                        "args": {"question": "How many cancelled orders exist?"},
                        "id": "ask_1",
                        "type": "tool_call",
                    }
                ],
            )
        tool_msg = messages[-1]
        data = json.loads(tool_msg.content)
        return AIMessage(content=f"Cancelled orders: {data['rows'][0]['cnt']}.")

    async def fake_draft_ainvoke(messages):
        nonlocal draft_calls
        draft_calls += 1
        if draft_calls == 1:
            # First draft has a column error to exercise self-correction loop
            return SqlDraft(sql="SELECT COUNT(*) AS cnt FROM orders WHERE wrong_col = 1", rationale="bad col")
        if draft_calls == 2:
            # Second draft fixes column after SQL error, then user will reject with feedback
            assert "wrong_col" in messages[-1].content
            return SqlDraft(sql="SELECT COUNT(*) AS cnt FROM orders", rationale="all orders")
        # Third draft incorporates user's rejection feedback
        assert "cancelled" in messages[-1].content
        return SqlDraft(
            sql="SELECT COUNT(*) AS cnt FROM orders WHERE status = 'cancelled'",
            rationale="filtered by cancelled",
        )

    fake_bound_parent = AsyncMock()
    fake_bound_parent.ainvoke = fake_parent_ainvoke
    fake_parent_llm = MagicMock()
    fake_parent_llm.bind_tools.return_value = fake_bound_parent

    fake_structured_draft = AsyncMock()
    fake_structured_draft.ainvoke = fake_draft_ainvoke
    fake_sub_llm = MagicMock()
    fake_sub_llm.with_structured_output.return_value = fake_structured_draft

    async def run_flow():
        bot = create_graph(InMemorySaver(), sql_tools)
        cfg = {"configurable": {"thread_id": "subgraph-1", "connection_id": BUILTIN_SAMPLE_ID}}

        # 1) Runs chat_node -> sql_agent (discover_schema -> draft_sql #1) -> pauses at sql_approval_node
        await bot.ainvoke({"messages": [HumanMessage(content="How many cancelled orders?")]}, config=cfg)
        st1 = await bot.aget_state(cfg, subgraphs=True)
        intr1 = st1.tasks[0].state.tasks[0].interrupts[0].value
        assert intr1["type"] == "sql_approval"
        assert "wrong_col" in intr1["tool_calls"][0]["sql"]

        # 2) Approve bad SQL -> execute_sql fails -> self-corrects to draft_sql #2 -> pauses again
        await bot.ainvoke(Command(resume={"action": "approve"}), config=cfg)
        st2 = await bot.aget_state(cfg, subgraphs=True)
        intr2 = st2.tasks[0].state.tasks[0].interrupts[0].value
        assert intr2["tool_calls"][0]["sql"] == "SELECT COUNT(*) AS cnt FROM orders"

        # 3) User rejects with feedback -> redrafts #3 -> pauses again
        await bot.ainvoke(
            Command(resume={"action": "reject", "feedback": "only count status = 'cancelled'"}),
            config=cfg,
        )
        st3 = await bot.aget_state(cfg, subgraphs=True)
        intr3 = st3.tasks[0].state.tasks[0].interrupts[0].value
        assert "cancelled" in intr3["tool_calls"][0]["sql"]

        # 4) User approves -> execute_sql succeeds -> returns single clean ToolMessage to chat_node
        final_res = await bot.ainvoke(Command(resume={"action": "approve"}), config=cfg)
        return final_res

    with (
        patch("app.agent.graph.llm", fake_parent_llm),
        patch("app.agent.sql_subgraph.llm", fake_sub_llm),
    ):
        final_state = asyncio.run(run_flow())

    # Verify parent ChatState['messages'] was NOT bloated with schema dumps or intermediate SQL retries
    msg_types = [m.type for m in final_state["messages"]]
    assert msg_types == ["human", "ai", "tool", "ai"]
    assert final_state["messages"][-1].content == "Cancelled orders: 2."


def test_report_subgraph_hitl_charts_and_docx():
    sql_tools = build_local_fallback_sql_tools()
    parent_calls = 0

    async def fake_parent_ainvoke(messages):
        nonlocal parent_calls
        parent_calls += 1
        if parent_calls == 1:
            return AIMessage(
                content="",
                tool_calls=[
                    {
                        "name": "build_report",
                        "args": {"topic": "Order status breakdown report"},
                        "id": "rep_1",
                        "type": "tool_call",
                    }
                ],
            )
        tool_msg = messages[-1]
        payload = json.loads(tool_msg.content)
        return AIMessage(content=f"Report ready: {payload['report']['filename']}")

    async def fake_structured_ainvoke(messages):
        sys_text = str(messages[0].content)
        if "report planner" in sys_text:
            return ReportPlan(
                report_title="Order Status Executive Report",
                queries=[
                    PlannedReportQuery(
                        purpose="Order counts by status",
                        sql="SELECT status, COUNT(*) AS cnt FROM orders GROUP BY status ORDER BY cnt DESC",
                        chart_type="bar",
                        chart_title="Orders by Status",
                        x_key="status",
                        y_key="cnt",
                        y_label="Order Count",
                        value_format="number",
                    )
                ],
            )
        return ReportContentDraft(
            executive_summary="Completed orders represent the vast majority of volume.",
            kpis=[ReportKpiItem(label="Statuses Tracked", value="3", delta="Active")],
            sections=[ReportSectionItem(heading="Status Distribution", body="Most orders are completed.", bullets=["2 cancelled orders"])],
            tables=[ReportTableItem(title="Breakdown", columns=["status", "cnt"], rows=[["completed", 29]])],
        )

    fake_bound_parent = AsyncMock()
    fake_bound_parent.ainvoke = fake_parent_ainvoke
    fake_parent_llm = MagicMock()
    fake_parent_llm.bind_tools.return_value = fake_bound_parent

    fake_structured_rep = AsyncMock()
    fake_structured_rep.ainvoke = fake_structured_ainvoke
    fake_rep_llm = MagicMock()
    fake_rep_llm.with_structured_output.return_value = fake_structured_rep

    async def run_flow():
        bot = create_graph(InMemorySaver(), sql_tools)
        cfg = {"configurable": {"thread_id": "report-sub-1", "connection_id": BUILTIN_SAMPLE_ID}}

        await bot.ainvoke({"messages": [HumanMessage(content="Build a report")]}, config=cfg)
        st = await bot.aget_state(cfg, subgraphs=True)
        intr = st.tasks[0].state.tasks[0].interrupts[0].value
        assert intr["type"] == "sql_approval"
        assert len(intr["tool_calls"]) == 1

        final_res = await bot.ainvoke(Command(resume={"action": "approve"}), config=cfg)
        return final_res

    with (
        patch("app.agent.graph.llm", fake_parent_llm),
        patch("app.agent.report_subgraph.llm", fake_rep_llm),
    ):
        final_state = asyncio.run(run_flow())

    msg_types = [m.type for m in final_state["messages"]]
    assert msg_types == ["human", "ai", "tool", "ai"]
    tool_payload = json.loads(final_state["messages"][2].content)
    assert tool_payload["report"]["__type"] == "report"
    assert len(tool_payload["charts"]) == 1
    report_path = resolve_report_path(tool_payload["report"]["report_id"])
    assert report_path.exists()
    report_path.unlink(missing_ok=True)


def test_visualization_subgraph_shape_retry_and_state_isolation():
    sql_tools = build_local_fallback_sql_tools()
    parent_calls = 0
    viz_calls = 0

    async def fake_parent_ainvoke(messages):
        nonlocal parent_calls
        parent_calls += 1
        if parent_calls == 1:
            return AIMessage(
                content="",
                tool_calls=[
                    {
                        "name": "ask_database",
                        "args": {"question": "Get revenue by category"},
                        "id": "ask_viz",
                        "type": "tool_call",
                    }
                ],
            )
        if parent_calls == 2:
            return AIMessage(
                content="",
                tool_calls=[
                    {
                        "name": "build_visualization",
                        "args": {"request": "Plot revenue by category as a bar chart"},
                        "id": "viz_1",
                        "type": "tool_call",
                    }
                ],
            )
        payload = json.loads(messages[-1].content)
        return AIMessage(content=f"Chart ready: {payload['chart']['title']}")

    async def fake_draft_sql(_messages):
        return SqlDraft(
            sql="SELECT p.category, SUM(oi.quantity * oi.unit_price) AS revenue FROM order_items oi JOIN products p ON oi.product_id = p.product_id GROUP BY p.category",
            rationale="revenue per category",
        )

    async def fake_chart_plan(messages):
        nonlocal viz_calls
        viz_calls += 1
        if viz_calls == 1:
            # Intentionally invalid y_key to test shape_series_data retry loop
            return ChartPlan(
                chart_type="bar",
                title="Revenue by Category",
                x_key="category",
                series=[ChartSeriesDraft(key="wrong_metric", label="Revenue")],
                value_format="currency",
            )
        assert "wrong_metric" in messages[-1].content
        return ChartPlan(
            chart_type="bar",
            title="Revenue by Category",
            x_key="category",
            series=[ChartSeriesDraft(key="revenue", label="Revenue ($)")],
            value_format="currency",
        )

    fake_bound_parent = AsyncMock()
    fake_bound_parent.ainvoke = fake_parent_ainvoke
    fake_parent_llm = MagicMock()
    fake_parent_llm.bind_tools.return_value = fake_bound_parent

    fake_structured_sql = AsyncMock()
    fake_structured_sql.ainvoke = fake_draft_sql
    fake_sql_llm = MagicMock()
    fake_sql_llm.with_structured_output.return_value = fake_structured_sql

    fake_structured_viz = AsyncMock()
    fake_structured_viz.ainvoke = fake_chart_plan
    fake_viz_llm = MagicMock()
    fake_viz_llm.with_structured_output.return_value = fake_structured_viz

    async def run_flow():
        bot = create_graph(InMemorySaver(), sql_tools)
        cfg = {"configurable": {"thread_id": "viz-sub-1", "connection_id": BUILTIN_SAMPLE_ID}}

        await bot.ainvoke({"messages": [HumanMessage(content="Plot revenue by category")]}, config=cfg)
        final_res = await bot.ainvoke(Command(resume={"action": "approve"}), config=cfg)
        return final_res

    with (
        patch("app.agent.graph.llm", fake_parent_llm),
        patch("app.agent.sql_subgraph.llm", fake_sql_llm),
        patch("app.agent.visualization_subgraph.llm", fake_viz_llm),
    ):
        final_state = asyncio.run(run_flow())

    msg_types = [m.type for m in final_state["messages"]]
    assert msg_types == ["human", "ai", "tool", "ai", "tool", "ai"]
    viz_payload = json.loads(final_state["messages"][4].content)
    assert viz_payload["chart"]["__type"] == "chart"
    assert viz_payload["chart"]["type"] == "bar"
    assert len(viz_payload["chart"]["data"]) >= 3
    assert final_state["messages"][-1].content == "Chart ready: Revenue by Category"


def test_fastapi_mcp_routes_and_subgraph_sse_streaming():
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

        async def fake_astream_interrupt(_input_state, config=None, stream_mode=None, subgraphs=False):
            yield (), "messages", (
                AIMessage(
                    content="",
                    tool_calls=[{"id": "ask_1", "name": "ask_database", "args": {"question": "Count"}}],
                ),
                {"langgraph_node": "chat_node"},
            )
            yield ("sql_agent:1",), "updates", {
                "discover_schema": {"tool_call_id": "ask_1", "retry_count": 0, "tables": ["orders", "customers"]}
            }
            yield ("sql_agent:1",), "updates", {
                "draft_sql": {"sql_query": "SELECT COUNT(*) FROM orders"}
            }

        fake_intr = MagicMock()
        fake_intr.value = {"type": "sql_approval", "tool_calls": [{"id": "ask_1:r0", "sql": "SELECT COUNT(*) FROM orders"}]}
        fake_sub_task = MagicMock()
        fake_sub_task.interrupts = [fake_intr]
        fake_sub_task.state = None
        fake_sub_state = MagicMock()
        fake_sub_state.tasks = [fake_sub_task]
        fake_parent_task = MagicMock()
        fake_parent_task.interrupts = []
        fake_parent_task.state = fake_sub_state
        fake_snapshot_intr = MagicMock()
        fake_snapshot_intr.tasks = [fake_parent_task]

        with (
            patch.object(app.state.chatbot, "astream", side_effect=fake_astream_interrupt),
            patch.object(app.state.chatbot, "aget_state", AsyncMock(return_value=fake_snapshot_intr)),
        ):
            with client.stream(
                "POST",
                "/api/v1/chat/",
                json={"query": "Test", "thread_id": "sse-1", "connection_id": "sample"},
            ) as stream_res:
                assert stream_res.status_code == 200
                body = "".join(stream_res.iter_text())
                assert "get_table_schema" in body
                assert "execute_readonly_sql" in body
                assert "event: interrupt" in body
                assert "data: [DONE]" in body

        async def fake_astream_resume(_input_state, config=None, stream_mode=None, subgraphs=False):
            yield ("sql_agent:1",), "updates", {
                "execute_sql": {
                    "messages": [
                        ToolMessage(
                            content=json.dumps({"sql": "SELECT COUNT(*) FROM orders", "row_count": 1, "execution_ms": 1.2}),
                            name="ask_database",
                            tool_call_id="ask_1",
                        )
                    ]
                }
            }
            yield (), "messages", (AIMessage(content="Done!"), {"langgraph_node": "chat_node"})

        fake_snapshot_done = MagicMock()
        fake_snapshot_done.tasks = []

        with (
            patch.object(app.state.chatbot, "astream", side_effect=fake_astream_resume),
            patch.object(app.state.chatbot, "aget_state", AsyncMock(return_value=fake_snapshot_done)),
        ):
            with client.stream(
                "POST",
                "/api/v1/chat/resume",
                json={"thread_id": "sse-1", "connection_id": "sample", "action": "approve"},
            ) as resume_res:
                assert resume_res.status_code == 200
                body = "".join(resume_res.iter_text())
                assert "event: tool_end" in body
                assert '"content": "Done!"' in body
                assert "data: [DONE]" in body
