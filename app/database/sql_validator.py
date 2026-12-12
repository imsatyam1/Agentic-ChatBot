import re

FORBIDDEN_KEYWORDS = {
    "INSERT",
    "UPDATE",
    "DELETE",
    "DROP",
    "ALTER",
    "TRUNCATE",
    "CREATE",
    "REPLACE",
    "MERGE",
    "ATTACH",
    "DETACH",
    "PRAGMA",
    "COPY",
    "GRANT",
    "REVOKE",
    "VACUUM",
    "CALL",
    "DO",
    "EXEC",
    "EXECUTE",
    "LOAD_EXTENSION",
    "SET",
    "SHOW",
}


class SqlValidationError(ValueError):
    """Raised when a SQL statement fails read-only validation."""


def _strip_comments_and_strings(sql: str) -> str:
    """Replace string literals and SQL comments with spaces for safe keyword scanning."""
    out: list[str] = []
    i = 0
    n = len(sql)
    in_single = False
    in_double = False
    in_line_comment = False
    in_block_comment = False

    while i < n:
        ch = sql[i]
        nxt = sql[i + 1] if i + 1 < n else ""

        if in_line_comment:
            if ch == "\n":
                in_line_comment = False
                out.append("\n")
            i += 1
            continue

        if in_block_comment:
            if ch == "*" and nxt == "/":
                in_block_comment = False
                out.append(" ")
                i += 2
            else:
                i += 1
            continue

        if in_single:
            if ch == "'" and nxt == "'":
                i += 2
                continue
            if ch == "'":
                in_single = False
                out.append(" ")
            i += 1
            continue

        if in_double:
            if ch == '"' and nxt == '"':
                i += 2
                continue
            if ch == '"':
                in_double = False
                out.append(" ")
            i += 1
            continue

        if ch == "-" and nxt == "-":
            in_line_comment = True
            i += 2
            continue

        if ch == "/" and nxt == "*":
            in_block_comment = True
            i += 2
            continue

        if ch == "'":
            in_single = True
            out.append(" ")
            i += 1
            continue

        if ch == '"':
            in_double = True
            out.append(" ")
            i += 1
            continue

        out.append(ch)
        i += 1

    if in_single or in_double or in_block_comment:
        raise SqlValidationError("Unterminated string literal or comment in SQL query.")

    return "".join(out)


def validate_readonly_sql(sql: str) -> str:
    """Validate that `sql` is a single read-only SELECT or WITH statement."""
    if not sql or not sql.strip():
        raise SqlValidationError("SQL query must not be empty.")

    cleaned = sql.strip().rstrip(";").strip()
    if not cleaned:
        raise SqlValidationError("SQL query must not be empty.")

    sanitized = _strip_comments_and_strings(cleaned)

    if ";" in sanitized:
        raise SqlValidationError(
            "Multiple SQL statements are not allowed. Submit a single SELECT or WITH query."
        )

    tokens = re.findall(r"[A-Za-z_][A-Za-z0-9_]*", sanitized)
    if not tokens:
        raise SqlValidationError("SQL query contains no valid SQL keywords.")

    first_keyword = tokens[0].upper()
    if first_keyword not in {"SELECT", "WITH"}:
        raise SqlValidationError(
            f"Only read-only SELECT or WITH queries are allowed (got '{first_keyword}')."
        )

    upper_tokens = {tok.upper() for tok in tokens}
    blocked = sorted(upper_tokens & FORBIDDEN_KEYWORDS)
    if blocked:
        raise SqlValidationError(
            f"Write or administrative SQL keyword(s) not allowed: {', '.join(blocked)}"
        )

    return cleaned
