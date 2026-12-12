import json
from typing import Any, Literal

from langchain_core.messages import HumanMessage, SystemMessage, ToolMessage
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command
from pydantic import BaseModel, Field

from app.agent.state import VisualizationSubgraphState
from app.agent.tools import DEFAULT_CHART_COLORS, generate_chart
from app.core.llm import llm

MAX_VIZ_RETRIES = 2


class ChartSeriesDraft(BaseModel):
    key: str = Field(..., description="Exact column/field name in the data rows for this series")
    label: str = Field(..., description="Human-readable legend label")
    color: str | None = Field(default=None, description="Optional hex color")


class ChartPlan(BaseModel):
    chart_type: Literal["bar", "line", "area", "pie"] = Field(
        ...,
        description="Use 'line' or 'area' for time series, 'bar' for comparisons, 'pie' for composition.",
    )
    title: str = Field(..., description="Concise chart title")
    subtitle: str = Field(default="", description="Optional short subtitle")
    x_key: str = Field(..., description="Exact column name for the X axis or pie slice label")
    series: list[ChartSeriesDraft] = Field(
        ...,
        min_length=1,
        max_length=4,
        description="1 or more numeric metrics to plot (use 1 series for pie)",
    )
    value_format: Literal["number", "currency", "percent"] = Field(default="number")


def _extract_rows_from_messages(messages: list[Any]) -> tuple[list[str], list[dict[str, Any]]]:
    """Find the most recent tabular SQL result in conversation messages."""
    for msg in reversed(messages):
        if getattr(msg, "type", "") != "tool":
            continue
        raw = getattr(msg, "content", "")
        if isinstance(raw, str):
            try:
                parsed = json.loads(raw)
            except json.JSONDecodeError:
                continue
        elif isinstance(raw, dict):
            parsed = raw
        else:
            continue

        if isinstance(parsed, dict) and isinstance(parsed.get("rows"), list) and parsed["rows"]:
            rows = [r for r in parsed["rows"] if isinstance(r, dict)]
            if rows:
                cols = list(parsed.get("columns") or rows[0].keys())
                return cols, rows
    return [], []


def _to_number_maybe(val: Any) -> float | int | None:
    if isinstance(val, bool) or val is None:
        return None
    if isinstance(val, (int, float)):
        return val
    if isinstance(val, str):
        cleaned = val.strip().replace(",", "").replace("$", "").rstrip("%")
        if not cleaned:
            return None
        try:
            num = float(cleaned)
            return int(num) if num.is_integer() and "." not in cleaned else num
        except ValueError:
            return None
    return None


def build_visualization_subgraph():
    """
    Build and compile the `visualization_agent` subgraph:
      choose_chart_type -> shape_series_data (self-corrects up to 2 retries) -> validate_and_emit_chart
    """

    async def choose_chart_type(state: VisualizationSubgraphState):
        messages = state.get("messages") or []
        request = state.get("request") or ""
        data_context = state.get("data_context") or ""
        tool_call_id = state.get("tool_call_id") or ""
        retry_count = int(state.get("retry_count") or 0)
        viz_error = state.get("viz_error") or ""

        if not tool_call_id and messages:
            last_msg = messages[-1]
            for tc in getattr(last_msg, "tool_calls", None) or []:
                if tc.get("name") == "build_visualization":
                    tool_call_id = str(tc.get("id") or "")
                    args = tc.get("args") or {}
                    request = str(args.get("request") or request)
                    data_context = str(args.get("data_context") or data_context)
                    break

        columns = list(state.get("columns") or [])
        raw_rows = list(state.get("raw_rows") or [])
        if not raw_rows:
            columns, raw_rows = _extract_rows_from_messages(messages)

        if not raw_rows and data_context:
            try:
                parsed_ctx = json.loads(data_context)
                if isinstance(parsed_ctx, list) and parsed_ctx and isinstance(parsed_ctx[0], dict):
                    raw_rows = parsed_ctx
                    columns = list(parsed_ctx[0].keys())
            except json.JSONDecodeError:
                pass

        if not raw_rows:
            return {
                "tool_call_id": tool_call_id or "viz_call",
                "request": request,
                "columns": [],
                "raw_rows": [],
                "viz_error": "No tabular data found to visualize. Run ask_database first.",
                "retry_count": retry_count,
            }

        system_prompt = (
            "You are a data visualization specialist. Choose the most informative chart type "
            "(bar, line, area, or pie), exact x_key, numeric series keys, and value_format "
            "from the available columns and sample rows. Use ONLY exact column names from the list."
        )
        user_parts = [
            f"Visualization Request:\n{request}",
            f"Available Columns: {json.dumps(columns)}",
            f"Sample Rows (first 5 of {len(raw_rows)}):\n{json.dumps(raw_rows[:5], default=str)}",
        ]
        if data_context:
            user_parts.append(f"Additional Context:\n{data_context}")
        if viz_error:
            user_parts.append(f"Previous chart plan failed validation:\n{viz_error}\nFix the column keys.")

        structured_llm = llm.with_structured_output(ChartPlan)
        plan = await structured_llm.ainvoke(
            [
                SystemMessage(content=system_prompt),
                HumanMessage(content="\n\n".join(user_parts)),
            ]
        )

        if isinstance(plan, ChartPlan):
            chart_type = plan.chart_type
            chart_title = plan.title
            chart_subtitle = plan.subtitle
            x_key = plan.x_key
            series = [s.model_dump() for s in plan.series]
            value_format = plan.value_format
        elif isinstance(plan, dict):
            chart_type = str(plan.get("chart_type") or "bar")
            chart_title = str(plan.get("title") or "Analysis Chart")
            chart_subtitle = str(plan.get("subtitle") or "")
            x_key = str(plan.get("x_key") or (columns[0] if columns else ""))
            series = list(plan.get("series") or [])
            value_format = str(plan.get("value_format") or "number")
        else:
            chart_type = "bar"
            chart_title = "Analysis Chart"
            chart_subtitle = ""
            x_key = columns[0] if columns else ""
            series = [{"key": columns[1], "label": columns[1]}] if len(columns) > 1 else []
            value_format = "number"

        return {
            "tool_call_id": tool_call_id or "viz_call",
            "request": request,
            "data_context": data_context,
            "columns": columns,
            "raw_rows": raw_rows,
            "chart_type": chart_type,
            "chart_title": chart_title,
            "chart_subtitle": chart_subtitle,
            "x_key": x_key,
            "series": series,
            "value_format": value_format,
            "viz_error": "",
            "retry_count": retry_count,
        }

    async def shape_series_data(
        state: VisualizationSubgraphState,
    ) -> Command[Literal["choose_chart_type", "validate_and_emit_chart", "__end__"]]:
        tool_call_id = state.get("tool_call_id") or "viz_call"
        raw_rows = state.get("raw_rows") or []
        columns = state.get("columns") or []
        retry_count = int(state.get("retry_count") or 0)

        if not raw_rows:
            err_msg = state.get("viz_error") or "No data available to visualize."
            return Command(
                update={
                    "messages": [
                        ToolMessage(
                            tool_call_id=tool_call_id,
                            name="build_visualization",
                            content=json.dumps({"error": err_msg}),
                        )
                    ]
                },
                goto=END,
            )

        x_key = state.get("x_key") or ""
        series = state.get("series") or []
        chart_type = state.get("chart_type") or "bar"

        if x_key not in columns:
            err = f"x_key '{x_key}' is not in available columns {columns}."
            if retry_count < MAX_VIZ_RETRIES:
                return Command(
                    update={"viz_error": err, "retry_count": retry_count + 1},
                    goto="choose_chart_type",
                )
            return Command(
                update={
                    "messages": [
                        ToolMessage(
                            tool_call_id=tool_call_id,
                            name="build_visualization",
                            content=json.dumps({"error": err}),
                        )
                    ]
                },
                goto=END,
            )

        valid_series: list[dict[str, Any]] = []
        missing_keys: list[str] = []
        for idx, s in enumerate(series):
            key = str(s.get("key") or "")
            if key not in columns:
                missing_keys.append(key)
                continue
            valid_series.append(
                {
                    "key": key,
                    "label": str(s.get("label") or key),
                    "color": s.get("color") or DEFAULT_CHART_COLORS[idx % len(DEFAULT_CHART_COLORS)],
                }
            )

        if missing_keys or not valid_series:
            err = f"Series column(s) {missing_keys or ['(none)']} not found in {columns}."
            if retry_count < MAX_VIZ_RETRIES:
                return Command(
                    update={"viz_error": err, "retry_count": retry_count + 1},
                    goto="choose_chart_type",
                )
            return Command(
                update={
                    "messages": [
                        ToolMessage(
                            tool_call_id=tool_call_id,
                            name="build_visualization",
                            content=json.dumps({"error": err}),
                        )
                    ]
                },
                goto=END,
            )

        if chart_type == "pie":
            valid_series = valid_series[:1]

        shaped_rows: list[dict[str, Any]] = []
        for row in raw_rows[:50]:
            item: dict[str, Any] = {x_key: "" if row.get(x_key) is None else str(row.get(x_key))}
            has_numeric = False
            for s in valid_series:
                num_val = _to_number_maybe(row.get(s["key"]))
                if num_val is not None:
                    has_numeric = True
                    item[s["key"]] = num_val
                else:
                    item[s["key"]] = 0
            if has_numeric:
                shaped_rows.append(item)

        if not shaped_rows:
            err = f"Selected series {[s['key'] for s in valid_series]} contained no numeric values."
            if retry_count < MAX_VIZ_RETRIES:
                return Command(
                    update={"viz_error": err, "retry_count": retry_count + 1},
                    goto="choose_chart_type",
                )
            return Command(
                update={
                    "messages": [
                        ToolMessage(
                            tool_call_id=tool_call_id,
                            name="build_visualization",
                            content=json.dumps({"error": err}),
                        )
                    ]
                },
                goto=END,
            )

        return Command(
            update={
                "series": valid_series,
                "shaped_data": shaped_rows,
            },
            goto="validate_and_emit_chart",
        )

    async def validate_and_emit_chart(state: VisualizationSubgraphState):
        tool_call_id = state.get("tool_call_id") or "viz_call"
        chart_res = generate_chart.invoke(
            {
                "chart_type": state.get("chart_type") or "bar",
                "title": state.get("chart_title") or "Analysis Chart",
                "subtitle": state.get("chart_subtitle") or "",
                "x_key": state.get("x_key") or "",
                "series": state.get("series") or [],
                "data": state.get("shaped_data") or [],
                "value_format": state.get("value_format") or "number",
            }
        )

        payload = (
            {"error": chart_res["error"]}
            if isinstance(chart_res, dict) and chart_res.get("error")
            else {"chart": chart_res}
        )
        return {
            "messages": [
                ToolMessage(
                    tool_call_id=tool_call_id,
                    name="build_visualization",
                    content=json.dumps(payload),
                )
            ]
        }

    builder = StateGraph(VisualizationSubgraphState)
    builder.add_node("choose_chart_type", choose_chart_type)
    builder.add_node("shape_series_data", shape_series_data)
    builder.add_node("validate_and_emit_chart", validate_and_emit_chart)

    builder.add_edge(START, "choose_chart_type")
    builder.add_edge("choose_chart_type", "shape_series_data")
    builder.add_edge("validate_and_emit_chart", END)

    return builder.compile()
