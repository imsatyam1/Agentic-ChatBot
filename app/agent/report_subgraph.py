import json
from typing import Any, Literal

from langchain_core.messages import HumanMessage, SystemMessage, ToolMessage
from langchain_core.runnables import RunnableConfig
from langchain_core.tools import BaseTool
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt
from pydantic import BaseModel, Field

from app.agent.sql_subgraph import _format_schema_context
from app.agent.state import ReportSubgraphState
from app.agent.tools import (
    ReportKpiItem,
    ReportSectionItem,
    ReportTableItem,
    generate_chart,
)
from app.core.llm import llm
from app.database.registry import (
    BUILTIN_SAMPLE_ID,
    get_connection_dialect,
    list_connections,
)
from app.services.report_service import create_docx_report

MAX_REPORT_PLAN_RETRIES = 3


class PlannedReportQuery(BaseModel):
    purpose: str = Field(..., description="Short business label for what this query measures")
    sql: str = Field(..., description="Read-only SELECT or WITH SQL query")
    chart_type: Literal["none", "bar", "line", "area", "pie"] = Field(
        default="none",
        description="Optional chart visualization type for this query's rows",
    )
    chart_title: str = Field(default="", description="Chart title when chart_type != 'none'")
    x_key: str = Field(default="", description="Column name for X axis / pie slice label")
    y_key: str = Field(default="", description="Numeric column name for Y axis / slice value")
    y_label: str = Field(default="", description="Human-readable metric label")
    value_format: Literal["number", "currency", "percent"] = Field(default="number")


class ReportPlan(BaseModel):
    report_title: str = Field(..., description="Executive title for the Word report")
    queries: list[PlannedReportQuery] = Field(
        ...,
        min_length=1,
        max_length=4,
        description="1 to 4 read-only SQL queries to gather report KPIs, tables, and charts",
    )


class ReportContentDraft(BaseModel):
    executive_summary: str = Field(..., description="Clear 2-4 sentence executive summary")
    kpis: list[ReportKpiItem] = Field(default_factory=list)
    sections: list[ReportSectionItem] = Field(default_factory=list)
    tables: list[ReportTableItem] = Field(default_factory=list)


def build_report_subgraph(sql_tools: list[BaseTool]):
    """
    Build and compile the `report_agent` subgraph:
      plan_report -> report_sql_approval (mandatory HITL) -> gather_data_and_charts -> draft_sections -> render_docx
    Compiled without a checkpointer so the parent AsyncSqliteSaver manages checkpoints & interrupts.
    """
    tools_by_name = {t.name: t for t in sql_tools}

    async def plan_report(state: ReportSubgraphState, config: RunnableConfig):
        messages = state.get("messages") or []
        topic = state.get("topic") or ""
        tool_call_id = state.get("tool_call_id") or ""
        retry_count = int(state.get("retry_count") or 0)
        feedback = state.get("feedback") or ""

        if not tool_call_id and messages:
            last_msg = messages[-1]
            for tc in getattr(last_msg, "tool_calls", None) or []:
                if tc.get("name") == "build_report":
                    tool_call_id = str(tc.get("id") or "")
                    topic = str((tc.get("args") or {}).get("topic") or topic)
                    break

        if not topic and messages:
            for msg in reversed(messages):
                if getattr(msg, "type", "") == "human":
                    topic = str(msg.content)
                    break

        schema_context = state.get("schema_context") or ""
        if not schema_context:
            list_res = await tools_by_name["list_tables"].ainvoke({}, config=config)
            tables: list[str] = list_res.get("tables") or [] if isinstance(list_res, dict) else []
            if tables:
                schema_res = await tools_by_name["get_table_schema"].ainvoke(
                    {"table_names": tables},
                    config=config,
                )
                if isinstance(schema_res, dict):
                    schema_context = _format_schema_context(schema_res)

        connection_id = str(
            (config or {}).get("configurable", {}).get("connection_id", BUILTIN_SAMPLE_ID)
        )
        dialect = get_connection_dialect(connection_id)

        system_prompt = (
            f"You are an analytics report planner for a {dialect.upper()} database. "
            "Design 1 to 4 read-only SELECT or WITH SQL queries to gather the exact data needed "
            "for an executive business report (KPIs, breakdowns, trends). "
            "Use ONLY tables and columns from the schema below. Include chart metadata for up to 2 "
            "queries that represent trends or category comparisons."
        )
        user_parts = [
            f"Report Topic:\n{topic}",
            f"Database Schema ({dialect}):\n{schema_context or '(no tables found)'}",
        ]
        if feedback:
            user_parts.append(f"User feedback on previous queries:\n{feedback}\nRevise the queries accordingly.")

        structured_llm = llm.with_structured_output(ReportPlan)
        plan = await structured_llm.ainvoke(
            [
                SystemMessage(content=system_prompt),
                HumanMessage(content="\n\n".join(user_parts)),
            ]
        )

        if isinstance(plan, ReportPlan):
            report_title = plan.report_title.strip() or "Executive Analytics Report"
            raw_queries = [q.model_dump() for q in plan.queries]
        elif isinstance(plan, dict):
            report_title = str(plan.get("report_title") or "Executive Analytics Report").strip()
            raw_queries = list(plan.get("queries") or [])
        else:
            report_title = "Executive Analytics Report"
            raw_queries = []

        planned_queries: list[dict[str, str]] = []
        base_id = tool_call_id or "rep_call"
        for idx, q in enumerate(raw_queries):
            planned_queries.append(
                {
                    "id": f"{base_id}:r{retry_count}:q{idx}",
                    "purpose": str(q.get("purpose") or f"Query {idx + 1}"),
                    "sql": str(q.get("sql") or "").strip(),
                    "chart_type": str(q.get("chart_type") or "none"),
                    "chart_title": str(q.get("chart_title") or ""),
                    "x_key": str(q.get("x_key") or ""),
                    "y_key": str(q.get("y_key") or ""),
                    "y_label": str(q.get("y_label") or ""),
                    "value_format": str(q.get("value_format") or "number"),
                }
            )

        return {
            "topic": topic,
            "tool_call_id": base_id,
            "schema_context": schema_context,
            "report_title": report_title,
            "planned_queries": planned_queries,
            "retry_count": retry_count,
            "feedback": "",
        }

    async def report_sql_approval(
        state: ReportSubgraphState,
    ) -> Command[Literal["gather_data_and_charts", "plan_report", "__end__"]]:
        """Mandatory HITL gate before running the planned report SQL queries."""
        tool_call_id = state.get("tool_call_id") or "rep_call"
        retry_count = int(state.get("retry_count") or 0)
        planned_queries = state.get("planned_queries") or []

        if not planned_queries:
            return Command(
                update={
                    "messages": [
                        ToolMessage(
                            tool_call_id=tool_call_id,
                            name="build_report",
                            content=json.dumps({"error": "No SQL queries could be planned for this report."}),
                        )
                    ]
                },
                goto=END,
            )

        decision = interrupt(
            {
                "type": "sql_approval",
                "tool_calls": [
                    {
                        "id": q["id"],
                        "sql": q["sql"],
                        "purpose": q.get("purpose", ""),
                    }
                    for q in planned_queries
                ],
            }
        )

        if not isinstance(decision, dict):
            decision = {}

        action = str(decision.get("action", "reject")).lower()

        if action == "approve":
            return Command(goto="gather_data_and_charts")

        if action == "edit":
            edited_queries = decision.get("edited_queries")
            edited_sql = str(decision.get("edited_sql") or "").strip()
            updated: list[dict[str, str]] = []
            for idx, q in enumerate(planned_queries):
                new_sql = q["sql"]
                if isinstance(edited_queries, dict) and q["id"] in edited_queries:
                    candidate = str(edited_queries[q["id"]] or "").strip()
                    if candidate:
                        new_sql = candidate
                elif idx == 0 and edited_sql:
                    new_sql = edited_sql
                updated.append({**q, "sql": new_sql})
            return Command(update={"planned_queries": updated}, goto="gather_data_and_charts")

        feedback = str(decision.get("feedback") or "").strip()
        if feedback and retry_count < MAX_REPORT_PLAN_RETRIES:
            return Command(
                update={
                    "feedback": feedback,
                    "retry_count": retry_count + 1,
                },
                goto="plan_report",
            )

        reason = feedback or "User rejected executing the planned report SQL queries."
        return Command(
            update={
                "messages": [
                    ToolMessage(
                        tool_call_id=tool_call_id,
                        name="build_report",
                        content=json.dumps({"error": reason}),
                    )
                ]
            },
            goto=END,
        )

    async def gather_data_and_charts(state: ReportSubgraphState, config: RunnableConfig):
        planned_queries = state.get("planned_queries") or []
        query_results: list[dict[str, Any]] = []
        charts: list[dict[str, Any]] = []

        for q in planned_queries:
            res = await tools_by_name["execute_readonly_sql"].ainvoke(
                {"sql": q["sql"]},
                config=config,
            )
            query_results.append(
                {
                    "id": q["id"],
                    "purpose": q.get("purpose", ""),
                    "sql": q["sql"],
                    "result": res,
                }
            )

            chart_type = q.get("chart_type", "none")
            if (
                chart_type in {"bar", "line", "area", "pie"}
                and isinstance(res, dict)
                and not res.get("error")
                and res.get("rows")
            ):
                cols = res.get("columns") or []
                rows = res.get("rows") or []
                x_key = q.get("x_key") if q.get("x_key") in cols else (cols[0] if cols else "")
                y_key = q.get("y_key") if q.get("y_key") in cols else (cols[1] if len(cols) > 1 else "")
                if x_key and y_key:
                    chart_res = generate_chart.invoke(
                        {
                            "chart_type": chart_type,
                            "title": q.get("chart_title") or q.get("purpose") or "Analysis Chart",
                            "x_key": x_key,
                            "series": [
                                {
                                    "key": y_key,
                                    "label": q.get("y_label") or y_key,
                                }
                            ],
                            "data": rows,
                            "value_format": q.get("value_format") or "number",
                        }
                    )
                    if isinstance(chart_res, dict) and chart_res.get("__type") == "chart":
                        charts.append(chart_res)

        return {
            "query_results": query_results,
            "charts": charts,
        }

    async def draft_sections(state: ReportSubgraphState):
        report_title = state.get("report_title") or "Executive Analytics Report"
        topic = state.get("topic") or ""
        query_results = state.get("query_results") or []

        system_prompt = (
            "You are an executive business analyst writing a formal report from verified SQL results. "
            "Use ONLY exact facts and numbers present in the query results below. Never invent metrics. "
            "Produce a concise executive summary, 3-5 KPI cards, 2-4 analytical narrative sections with "
            "bullet takeaways, and clean summary tables."
        )
        user_msg = (
            f"Report Title: {report_title}\n"
            f"Requested Topic: {topic}\n\n"
            f"Verified SQL Results:\n{json.dumps(query_results, default=str)}"
        )

        structured_llm = llm.with_structured_output(ReportContentDraft)
        draft = await structured_llm.ainvoke(
            [
                SystemMessage(content=system_prompt),
                HumanMessage(content=user_msg),
            ]
        )

        if isinstance(draft, ReportContentDraft):
            return {
                "executive_summary": draft.executive_summary,
                "kpis": [k.model_dump() for k in draft.kpis],
                "sections": [s.model_dump() for s in draft.sections],
                "tables": [t.model_dump() for t in draft.tables],
            }

        if isinstance(draft, dict):
            return {
                "executive_summary": str(draft.get("executive_summary") or ""),
                "kpis": list(draft.get("kpis") or []),
                "sections": list(draft.get("sections") or []),
                "tables": list(draft.get("tables") or []),
            }

        return {
            "executive_summary": f"Analytics report for: {topic}",
            "kpis": [],
            "sections": [],
            "tables": [],
        }

    async def render_docx(state: ReportSubgraphState, config: RunnableConfig):
        configurable = (config or {}).get("configurable", {})
        thread_id = str(configurable.get("thread_id", ""))
        connection_id = str(configurable.get("connection_id", BUILTIN_SAMPLE_ID))
        tool_call_id = state.get("tool_call_id") or "rep_call"

        connection_label = connection_id
        for conn in list_connections():
            if conn["id"] == connection_id:
                connection_label = f"{conn['name']} ({conn['db_type']})"
                break

        sql_queries = [q["sql"] for q in (state.get("planned_queries") or []) if q.get("sql")]
        report_meta = create_docx_report(
            title=state.get("report_title") or "Executive Analytics Report",
            executive_summary=state.get("executive_summary") or "",
            kpis=state.get("kpis") or [],
            sections=state.get("sections") or [],
            tables=state.get("tables") or [],
            sql_queries=sql_queries,
            connection_label=connection_label,
            thread_id=thread_id,
        )

        payload = {
            "report": report_meta,
            "charts": state.get("charts") or [],
            "sql_queries": sql_queries,
            "query_count": len(state.get("query_results") or []),
        }
        return {
            "messages": [
                ToolMessage(
                    tool_call_id=tool_call_id,
                    name="build_report",
                    content=json.dumps(payload),
                )
            ]
        }

    builder = StateGraph(ReportSubgraphState)
    builder.add_node("plan_report", plan_report)
    builder.add_node("report_sql_approval", report_sql_approval)
    builder.add_node("gather_data_and_charts", gather_data_and_charts)
    builder.add_node("draft_sections", draft_sections)
    builder.add_node("render_docx", render_docx)

    builder.add_edge(START, "plan_report")
    builder.add_edge("plan_report", "report_sql_approval")
    builder.add_edge("gather_data_and_charts", "draft_sections")
    builder.add_edge("draft_sections", "render_docx")
    builder.add_edge("render_docx", END)

    return builder.compile()