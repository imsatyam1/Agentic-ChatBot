import json
import re
from typing import Any, Literal

from langchain_core.messages import HumanMessage, SystemMessage, ToolMessage
from langchain_core.runnables import RunnableConfig
from langchain_core.tools import BaseTool
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt
from pydantic import BaseModel, Field

from app.agent.state import SqlSubgraphState
from app.core.llm import llm
from app.database.registry import BUILTIN_SAMPLE_ID, get_connection_dialect

MAX_SQL_RETRIES = 3

class SqlDraft(BaseModel):
    sql: str = Field(..., description="Single read-only SELECT or WITH SQL query.")
    rationale: str = Field(
        default="",
        description="Brief explanation of how this query answers the question.",
    )


def _format_schema_context(schema_payload: dict[str, Any]) -> str:
    tables = schema_payload.get("tables") or []
    lines: list[str] = []
    for tbl in tables:
        name = tbl.get("table", "")
        row_count = tbl.get("row_count")
        count_str = f" (~{row_count} rows)" if row_count is not None else ""
        lines.append(f"Table `{name}`{count_str}:")
        for col in tbl.get("columns") or []:
            flags: list[str] = []
            if col.get("primary_key"):
                flags.append("PK")
            if col.get("foreign_key"):
                flags.append(f"FK -> {col['foreign_key']}")
            if not col.get("nullable", True):
                flags.append("NOT NULL")
            flag_str = f" [{', '.join(flags)}]" if flags else ""
            lines.append(f"  - {col['name']}: {col['type']}{flag_str}")

        sample_rows = tbl.get("sample_rows") or []
        if sample_rows:
            lines.append(f"  Sample rows: {json.dumps(sample_rows[:2])}")
    return "\n".join(lines)


def _extract_sql_fallback(raw_text: str) -> str:
    match = re.search(r"```(?:sql)?\s*([\s\S]*?)```", raw_text, flags=re.IGNORECASE)
    if match:
        return match.group(1).strip()
    return raw_text.strip()


def build_sql_subgraph(sql_tools: list[BaseTool]):
    """
    Build and compile the `sql_agent` subgraph:
      discover_schema -> draft_sql -> sql_approval_node (mandatory HITL) -> execute_sql
      with up to MAX_SQL_RETRIES self-correction loops back to draft_sql.
    Compiled without a checkpointer so parent AsyncSqliteSaver manages checkpoints & interrupts.
    """
    tools_by_name = {t.name: t for t in sql_tools}

    async def discover_schema(state: SqlSubgraphState, config: RunnableConfig):
        messages = state.get("messages") or []
        question = state.get("question") or ""
        tool_call_id = state.get("tool_call_id") or ""

        if messages:
            last_msg = messages[-1]
            for tc in getattr(last_msg, "tool_calls", None) or []:
                if tc.get("name") == "ask_database":
                    tool_call_id = str(tc.get("id") or "")
                    question = str((tc.get("args") or {}).get("question") or question)
                    break

        if not question and messages:
            for msg in reversed(messages):
                if getattr(msg, "type", "") == "human":
                    question = str(msg.content)
                    break

        list_res = await tools_by_name["list_tables"].ainvoke({}, config=config)
        tables: list[str] = list_res.get("tables") or [] if isinstance(list_res, dict) else []

        schema_context = ""
        if tables:
            schema_res = await tools_by_name["get_table_schema"].ainvoke(
                {"table_names": tables},
                config=config,
            )
            if isinstance(schema_res, dict):
                schema_context = _format_schema_context(schema_res)

        return {
            "question": question,
            "tool_call_id": tool_call_id,
            "tables": tables,
            "schema_context": schema_context,
            "sql_query": "",
            "sql_rationale": "",
            "sql_error": "",
            "retry_count": 0,
        }

    async def draft_sql(state: SqlSubgraphState, config: RunnableConfig):
        connection_id = str(
            (config or {}).get("configurable", {}).get("connection_id", BUILTIN_SAMPLE_ID)
        )
        dialect = get_connection_dialect(connection_id)
        question = state.get("question") or ""
        schema_context = state.get("schema_context") or "(no tables found)"
        prev_error = state.get("sql_error") or ""
        prev_sql = state.get("sql_query") or ""

        system_prompt = (
            f"You are an expert {dialect.upper()} SQL generator. "
            "Write a single, accurate, read-only SELECT or WITH query using ONLY the tables "
            "and columns provided in the schema below. Never use DML/DDL keywords."
        )

        user_parts = [
            f"Question:\n{question}",
            f"Database Schema ({dialect}):\n{schema_context}",
        ]
        if prev_error:
            user_parts.append(
                f"Previous SQL failed or was rejected:\nPrevious SQL:\n{prev_sql}\n"
                f"Error/Feedback:\n{prev_error}\nPlease fix the SQL query."
            )

        prompt_messages = [
            SystemMessage(content=system_prompt),
            HumanMessage(content="\n\n".join(user_parts)),
        ]

        sql_query = ""
        rationale = ""
        try:
            structured_llm = llm.with_structured_output(SqlDraft)
            draft = await structured_llm.ainvoke(prompt_messages)
            if isinstance(draft, SqlDraft):
                sql_query = draft.sql.strip()
                rationale = draft.rationale.strip()
            elif isinstance(draft, dict):
                sql_query = str(draft.get("sql") or "").strip()
                rationale = str(draft.get("rationale") or "").strip()
        except Exception:
            raw_resp = await llm.ainvoke(prompt_messages)
            sql_query = _extract_sql_fallback(str(getattr(raw_resp, "content", "")))

        return {
            "sql_query": sql_query,
            "sql_rationale": rationale,
        }

    async def sql_approval_node(
        state: SqlSubgraphState,
    ) -> Command[Literal["execute_sql", "draft_sql", "__end__"]]:
        """Mandatory HITL gate inside the subgraph before executing SQL."""
        tool_call_id = state.get("tool_call_id") or "sql_call"
        retry_count = int(state.get("retry_count") or 0)
        sql_query = state.get("sql_query") or ""

        decision = interrupt(
            {
                "type": "sql_approval",
                "tool_calls": [
                    {
                        "id": f"{tool_call_id}:r{retry_count}",
                        "sql": sql_query,
                    }
                ],
            }
        )

        if not isinstance(decision, dict):
            decision = {}

        action = str(decision.get("action", "reject")).lower()

        if action == "approve":
            return Command(goto="execute_sql")

        if action == "edit":
            edited_sql = str(decision.get("edited_sql") or "").strip()
            if edited_sql:
                return Command(update={"sql_query": edited_sql}, goto="execute_sql")
            return Command(goto="execute_sql")

        feedback = str(decision.get("feedback") or "").strip()
        if feedback and retry_count < MAX_SQL_RETRIES:
            return Command(
                update={
                    "sql_error": f"User rejected query with feedback: {feedback}",
                    "retry_count": retry_count + 1,
                },
                goto="draft_sql",
            )

        reason = feedback or "User rejected executing the generated SQL query."
        rejection_msg = ToolMessage(
            tool_call_id=tool_call_id,
            name="ask_database",
            content=json.dumps({"sql": sql_query, "error": reason}),
        )
        return Command(update={"messages": [rejection_msg]}, goto=END)

    async def execute_sql(
        state: SqlSubgraphState,
        config: RunnableConfig,
    ) -> Command[Literal["draft_sql", "__end__"]]:
        tool_call_id = state.get("tool_call_id") or "sql_call"
        sql_query = state.get("sql_query") or ""
        retry_count = int(state.get("retry_count") or 0)

        result = await tools_by_name["execute_readonly_sql"].ainvoke(
            {"sql": sql_query},
            config=config,
        )

        if isinstance(result, dict) and result.get("error"):
            err_text = str(result["error"])
            if retry_count < MAX_SQL_RETRIES:
                return Command(
                    update={
                        "sql_error": err_text,
                        "retry_count": retry_count + 1,
                    },
                    goto="draft_sql",
                )

            final_err_payload = {
                "sql": sql_query,
                "error": err_text,
                "retries_exhausted": retry_count,
            }
            return Command(
                update={
                    "messages": [
                        ToolMessage(
                            tool_call_id=tool_call_id,
                            name="ask_database",
                            content=json.dumps(final_err_payload),
                        )
                    ]
                },
                goto=END,
            )

        payload = {
            "sql": sql_query,
            "rationale": state.get("sql_rationale") or "",
            **(result if isinstance(result, dict) else {"result": result}),
        }
        return Command(
            update={
                "messages": [
                    ToolMessage(
                        tool_call_id=tool_call_id,
                        name="ask_database",
                        content=json.dumps(payload),
                    )
                ]
            },
            goto=END,
        )

    builder = StateGraph(SqlSubgraphState)
    builder.add_node("discover_schema", discover_schema)
    builder.add_node("draft_sql", draft_sql)
    builder.add_node("sql_approval_node", sql_approval_node)
    builder.add_node("execute_sql", execute_sql)

    builder.add_edge(START, "discover_schema")
    builder.add_edge("discover_schema", "draft_sql")
    builder.add_edge("draft_sql", "sql_approval_node")

    return builder.compile()
