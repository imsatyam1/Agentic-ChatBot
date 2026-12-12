from langgraph.graph import END, START, StateGraph
from langgraph.prebuilt import ToolNode

from app.agent.edges import route_after_chat
from app.agent.nodes import create_chat_node
from app.agent.report_subgraph import build_report_subgraph
from app.agent.sql_subgraph import build_sql_subgraph
from app.agent.state import ChatState
from app.agent.tools import LOCAL_ANALYSIS_TOOLS, PARENT_AGENT_TOOLS
from app.agent.visualization_subgraph import build_visualization_subgraph
from app.core.llm import llm


def create_graph(checkpointer, sql_tools):
    """
    Compile the parent LangGraph agent with:
      - `chat_node`: orchestrates conversation and delegates SQL, chart, and report workflows
      - `sql_agent`: compiled subgraph (discover_schema -> draft_sql -> sql_approval_node -> execute_sql)
      - `report_agent`: compiled subgraph (plan_report -> report_sql_approval -> gather_data_and_charts -> draft_sections -> render_docx)
      - `visualization_agent`: compiled subgraph (choose_chart_type -> shape_series_data -> validate_and_emit_chart)
      - `tools`: ToolNode for local analysis tools (calculator)
    """
    llm_with_tools = llm.bind_tools(PARENT_AGENT_TOOLS)
    chat_node = create_chat_node(llm_with_tools)
    sql_subgraph = build_sql_subgraph(sql_tools)
    report_subgraph = build_report_subgraph(sql_tools)
    visualization_subgraph = build_visualization_subgraph()
    tool_node = ToolNode(LOCAL_ANALYSIS_TOOLS)

    graph = StateGraph(ChatState)
    graph.add_node("chat_node", chat_node)
    graph.add_node("sql_agent", sql_subgraph)
    graph.add_node("report_agent", report_subgraph)
    graph.add_node("visualization_agent", visualization_subgraph)
    graph.add_node("tools", tool_node)

    graph.add_edge(START, "chat_node")
    graph.add_conditional_edges(
        "chat_node",
        route_after_chat,
        {
            "sql_agent": "sql_agent",
            "report_agent": "report_agent",
            "visualization_agent": "visualization_agent",
            "tools": "tools",
            END: END,
        },
    )
    graph.add_edge("sql_agent", "chat_node")
    graph.add_edge("report_agent", "chat_node")
    graph.add_edge("visualization_agent", "chat_node")
    graph.add_edge("tools", "chat_node")

    return graph.compile(checkpointer=checkpointer)
