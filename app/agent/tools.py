import os
import httpx
from langchain_community.tools import DuckDuckGoSearchRun
from langchain_core.tools import tool
from app.core.llm import llm


def _build_search_tool():
    """Create DuckDuckGoSearchRun if `ddgs` is installed; otherwise expose a fallback tool."""
    try:
        return DuckDuckGoSearchRun(region="us-en")
    except ImportError:
        @tool("duckduckgo_search")
        def search_tool_unavailable(query: str) -> str:
            """Search the web using DuckDuckGo for recent information."""
            return (
                "Web search is unavailable because the 'ddgs' package is not installed. "
                f"Install it with `pip install -U ddgs` to search for: {query}"
            )

        return search_tool_unavailable


search_tool = _build_search_tool()


@tool
def calculator(first_num: float, second_num: float, operation: str) -> dict:
    """
    Perform a basic arithmetic operation on two numbers.
    Supported operations: add, sub, mul, div
    """
    op = operation.strip().lower()
    try:
        if op == "add":
            result = first_num + second_num
        elif op == "sub":
            result = first_num - second_num
        elif op == "mul":
            result = first_num * second_num
        elif op == "div":
            if second_num == 0:
                return {"error": "Division by zero is not allowed"}
            result = first_num / second_num
        else:
            return {"error": f"Unsupported operation '{operation}'"}

        return {
            "first_num": first_num,
            "second_num": second_num,
            "operation": op,
            "result": result,
        }
    except Exception as e:
        return {"error": str(e)}


@tool
async def get_stock_price(symbol: str) -> dict:
    """
    Fetch latest stock price for a given symbol (e.g. 'AAPL', 'TSLA')
    using Alpha Vantage.
    """
    clean_symbol = symbol.strip().upper()
    if not clean_symbol:
        return {"error": "Stock symbol must not be empty"}

    api_key = os.getenv("ALPHAVANTAGE_API_KEY", "PDK7X413F0IAE17D")
    url = "https://www.alphavantage.co/query"
    params = {
        "function": "GLOBAL_QUOTE",
        "symbol": clean_symbol,
        "apikey": api_key,
    }

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.get(url, params=params)
            response.raise_for_status()
            data = response.json()
    except httpx.HTTPError as e:
        return {"error": f"Failed to fetch stock price for '{clean_symbol}': {e}"}
    except ValueError:
        return {"error": f"Invalid JSON response for '{clean_symbol}'"}

    if isinstance(data, dict) and ("Error Message" in data or "Note" in data or "Information" in data):
        return {
            "error": data.get("Error Message") or data.get("Note") or data.get("Information")
        }

    return data


tools = [search_tool, get_stock_price, calculator]
llm_with_tool = llm.bind_tools(tools)
