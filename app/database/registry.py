import os
import sqlite3
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote_plus, urlparse

from cryptography.fernet import Fernet
from sqlalchemy import Engine, create_engine, event, inspect, text
from sqlalchemy.exc import SQLAlchemyError

from app.config import config
from app.database.seed_sample import ensure_sample_database
from app.database.sql_validator import SqlValidationError, validate_readonly_sql

STORAGES_DIR = Path("storages")
CONNECTIONS_DB_PATH = STORAGES_DIR / "connections.db"
FERNET_KEY_PATH = STORAGES_DIR / ".connections.key"

BUILTIN_SAMPLE_ID = "sample"
BUILTIN_ENV_ID = "configured"

_ENGINE_CACHE: dict[str, Engine] = {}


def _get_fernet() -> Fernet:
    env_key = os.getenv("CONNECTION_ENCRYPTION_KEY", "").strip()
    if env_key:
        return Fernet(env_key.encode("utf-8"))

    STORAGES_DIR.mkdir(parents=True, exist_ok=True)
    if FERNET_KEY_PATH.exists():
        key = FERNET_KEY_PATH.read_bytes().strip()
        return Fernet(key)

    key = Fernet.generate_key()
    FERNET_KEY_PATH.write_bytes(key)
    return Fernet(key)


def _init_registry_db() -> None:
    STORAGES_DIR.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(CONNECTIONS_DB_PATH) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS db_connections (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                db_type TEXT NOT NULL,
                host_label TEXT NOT NULL,
                encrypted_dsn TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.commit()


def _normalize_dsn(db_type: str, dsn: str) -> str:
    cleaned = dsn.strip()
    if not cleaned:
        raise ValueError("Database connection string or path is required.")

    if db_type == "sqlite":
        if cleaned.startswith("sqlite:///"):
            file_part = cleaned[len("sqlite:///"):]
        else:
            file_part = cleaned
        resolved = Path(file_part).expanduser().resolve()
        if not resolved.exists():
            raise ValueError(f"SQLite file not found: {resolved}")
        return f"sqlite:///{resolved.as_posix()}"

    if db_type == "postgresql":
        if cleaned.startswith("postgres://"):
            return cleaned.replace("postgres://", "postgresql+psycopg2://", 1)
        if cleaned.startswith("postgresql://"):
            return cleaned.replace("postgresql://", "postgresql+psycopg2://", 1)
        if cleaned.startswith("postgresql+psycopg2://"):
            return cleaned
        raise ValueError("PostgreSQL URL must start with postgresql:// or postgres://")

    if db_type == "mysql":
        if cleaned.startswith("mysql://"):
            return cleaned.replace("mysql://", "mysql+pymysql://", 1)
        if cleaned.startswith("mysql+pymysql://"):
            return cleaned
        raise ValueError("MySQL URL must start with mysql:// or mysql+pymysql://")

    raise ValueError(f"Unsupported database type '{db_type}'. Use postgresql, mysql, or sqlite.")


def build_dsn(
    *,
    db_type: str,
    connection_url: str | None = None,
    host: str | None = None,
    port: int | None = None,
    database: str | None = None,
    username: str | None = None,
    password: str | None = None,
    file_path: str | None = None,
    sslmode: str | None = None,
) -> tuple[str, str]:
    """Build normalized SQLAlchemy DSN and a safe non-secret host label."""
    kind = db_type.strip().lower()

    if connection_url and connection_url.strip():
        dsn = _normalize_dsn(kind, connection_url)
        return dsn, _extract_host_label(kind, dsn)

    if kind == "sqlite":
        if not file_path or not file_path.strip():
            raise ValueError("SQLite file path is required.")
        dsn = _normalize_dsn("sqlite", file_path)
        return dsn, _extract_host_label("sqlite", dsn)

    if not host or not database or not username:
        raise ValueError("Host, database name, and username are required.")

    user_q = quote_plus(username.strip())
    pass_q = quote_plus(password or "")
    host_clean = host.strip()
    db_clean = database.strip().lstrip("/")
    default_port = 5432 if kind == "postgresql" else 3306
    actual_port = port or default_port
    scheme = "postgresql+psycopg2" if kind == "postgresql" else "mysql+pymysql"
    auth = f"{user_q}:{pass_q}@" if password else f"{user_q}@"
    query = f"?sslmode={quote_plus(sslmode.strip())}" if (kind == "postgresql" and sslmode and sslmode.strip()) else ""
    dsn = f"{scheme}://{auth}{host_clean}:{actual_port}/{db_clean}{query}"
    return dsn, _extract_host_label(kind, dsn)


def _extract_host_label(db_type: str, dsn: str) -> str:
    if db_type == "sqlite":
        raw_path = dsn.replace("sqlite:///", "", 1)
        return Path(raw_path).name or raw_path
    parsed = urlparse(dsn)
    host = parsed.hostname or "localhost"
    port = f":{parsed.port}" if parsed.port else ""
    db_name = parsed.path.lstrip("/")
    return f"{host}{port}/{db_name}" if db_name else f"{host}{port}"


def _create_readonly_engine(dsn: str) -> Engine:
    is_sqlite = dsn.startswith("sqlite")
    is_postgres = dsn.startswith("postgresql")
    is_mysql = dsn.startswith("mysql")

    engine_kwargs: dict[str, Any] = {"pool_pre_ping": True}
    if is_sqlite:
        engine_kwargs["connect_args"] = {"check_same_thread": False}
    else:
        engine_kwargs["pool_size"] = 5
        engine_kwargs["max_overflow"] = 5

    engine = create_engine(dsn, **engine_kwargs)

    @event.listens_for(engine, "connect")
    def _enforce_readonly(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        try:
            if is_sqlite:
                cursor.execute("PRAGMA query_only = ON;")
                cursor.execute("PRAGMA busy_timeout = 5000;")
            elif is_postgres:
                cursor.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;")
                cursor.execute("SET statement_timeout = 10000;")
            elif is_mysql:
                cursor.execute("SET SESSION TRANSACTION READ ONLY;")
                cursor.execute("SET SESSION MAX_EXECUTION_TIME = 10000;")
        finally:
            cursor.close()

    return engine


def _resolve_dsn_for_connection(connection_id: str) -> tuple[str, str, str]:
    """Return (dsn, db_type, name) for a built-in or user-saved connection ID."""
    cid = (connection_id or BUILTIN_SAMPLE_ID).strip() or BUILTIN_SAMPLE_ID

    if cid == BUILTIN_SAMPLE_ID:
        sample_path = ensure_sample_database()
        dsn = f"sqlite:///{sample_path.resolve().as_posix()}"
        return dsn, "sqlite", "Sample Business DB"

    if cid == BUILTIN_ENV_ID and config.DATABASE_URL.strip():
        raw = config.DATABASE_URL.strip()
        kind = "sqlite" if raw.startswith("sqlite") else ("mysql" if raw.startswith("mysql") else "postgresql")
        return _normalize_dsn(kind, raw), kind, "Configured Environment DB"

    _init_registry_db()
    with sqlite3.connect(CONNECTIONS_DB_PATH) as conn:
        row = conn.execute(
            "SELECT name, db_type, encrypted_dsn FROM db_connections WHERE id = ?",
            (cid,),
        ).fetchone()

    if not row:
        raise ValueError(f"Database connection '{cid}' was not found.")

    name, db_type, encrypted_dsn = row
    fernet = _get_fernet()
    dsn = fernet.decrypt(encrypted_dsn.encode("utf-8")).decode("utf-8")
    return dsn, db_type, name


def get_engine_for_connection(connection_id: str) -> tuple[Engine, str]:
    cid = (connection_id or BUILTIN_SAMPLE_ID).strip() or BUILTIN_SAMPLE_ID
    cached = _ENGINE_CACHE.get(cid)
    if cached is not None:
        return cached, cached.dialect.name

    dsn, _db_type, _name = _resolve_dsn_for_connection(cid)
    engine = _create_readonly_engine(dsn)
    _ENGINE_CACHE[cid] = engine
    return engine, engine.dialect.name


def get_connection_dialect(connection_id: str) -> str:
    try:
        _engine, dialect = get_engine_for_connection(connection_id)
        return dialect
    except Exception:
        return "sql"


def list_connections() -> list[dict[str, Any]]:
    _init_registry_db()
    ensure_sample_database()
    items: list[dict[str, Any]] = [
        {
            "id": BUILTIN_SAMPLE_ID,
            "name": "Sample Business DB (SQLite)",
            "db_type": "sqlite",
            "host_label": "analytics_sample.db",
            "is_builtin": True,
            "created_at": "builtin",
        }
    ]

    if config.DATABASE_URL.strip():
        raw = config.DATABASE_URL.strip()
        kind = "sqlite" if raw.startswith("sqlite") else ("mysql" if raw.startswith("mysql") else "postgresql")
        items.append(
            {
                "id": BUILTIN_ENV_ID,
                "name": "Environment Database (.env)",
                "db_type": kind,
                "host_label": _extract_host_label(kind, _normalize_dsn(kind, raw)),
                "is_builtin": True,
                "created_at": "builtin",
            }
        )

    with sqlite3.connect(CONNECTIONS_DB_PATH) as conn:
        rows = conn.execute(
            "SELECT id, name, db_type, host_label, created_at FROM db_connections ORDER BY created_at DESC"
        ).fetchall()

    for row in rows:
        items.append(
            {
                "id": row[0],
                "name": row[1],
                "db_type": row[2],
                "host_label": row[3],
                "is_builtin": False,
                "created_at": row[4],
            }
        )
    return items


def test_connection(dsn: str) -> dict[str, Any]:
    engine = _create_readonly_engine(dsn)
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        tables = _list_tables_with_engine(engine)
        return {
            "ok": True,
            "dialect": engine.dialect.name,
            "table_count": len(tables),
        }
    finally:
        engine.dispose()


def create_connection(name: str, db_type: str, dsn: str, host_label: str) -> dict[str, Any]:
    clean_name = name.strip()
    if not clean_name:
        raise ValueError("Connection name is required.")

    # Verify connectivity before saving
    test_result = test_connection(dsn)

    _init_registry_db()
    conn_id = f"conn-{uuid.uuid4().hex[:10]}"
    now_iso = datetime.now(timezone.utc).isoformat()
    encrypted = _get_fernet().encrypt(dsn.encode("utf-8")).decode("utf-8")

    with sqlite3.connect(CONNECTIONS_DB_PATH) as conn:
        conn.execute(
            """
            INSERT INTO db_connections (id, name, db_type, host_label, encrypted_dsn, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (conn_id, clean_name, db_type, host_label, encrypted, now_iso),
        )
        conn.commit()

    return {
        "id": conn_id,
        "name": clean_name,
        "db_type": db_type,
        "host_label": host_label,
        "is_builtin": False,
        "created_at": now_iso,
        "table_count": test_result["table_count"],
    }


def delete_connection(connection_id: str) -> bool:
    if connection_id in {BUILTIN_SAMPLE_ID, BUILTIN_ENV_ID}:
        raise ValueError("Built-in connections cannot be deleted.")

    _init_registry_db()
    with sqlite3.connect(CONNECTIONS_DB_PATH) as conn:
        cur = conn.execute("DELETE FROM db_connections WHERE id = ?", (connection_id,))
        conn.commit()
        deleted = cur.rowcount > 0

    engine = _ENGINE_CACHE.pop(connection_id, None)
    if engine is not None:
        engine.dispose()

    return deleted


def _list_tables_with_engine(engine: Engine) -> list[str]:
    inspector = inspect(engine)
    dialect = engine.dialect.name

    if dialect == "postgresql":
        tables = inspector.get_table_names(schema="public")
        views = inspector.get_view_names(schema="public")
    else:
        tables = [t for t in inspector.get_table_names() if not t.startswith("sqlite_")]
        views = [v for v in inspector.get_view_names() if not v.startswith("sqlite_")]

    return sorted(set(tables) | set(views))


def list_tables_for_connection(connection_id: str) -> list[str]:
    engine, _dialect = get_engine_for_connection(connection_id)
    return _list_tables_with_engine(engine)


def _serialize_cell(value: Any) -> Any:
    if value is None or isinstance(value, (bool, int, float, str)):
        if isinstance(value, str) and len(value) > 200:
            return value[:200] + "..."
        return value
    return str(value)


def get_table_schema_for_connection(
    connection_id: str,
    table_names: list[str],
    include_samples: bool = True,
) -> dict[str, Any]:
    engine, dialect = get_engine_for_connection(connection_id)
    inspector = inspect(engine)
    available = set(_list_tables_with_engine(engine))
    schema = "public" if dialect == "postgresql" else None

    requested = table_names if table_names else sorted(available)
    result_tables: list[dict[str, Any]] = []
    missing: list[str] = []

    with engine.connect() as conn:
        for table_name in requested:
            if table_name not in available:
                missing.append(table_name)
                continue

            cols = inspector.get_columns(table_name, schema=schema)
            pk = inspector.get_pk_constraint(table_name, schema=schema) or {}
            pk_cols = set(pk.get("constrained_columns") or [])
            fks = inspector.get_foreign_keys(table_name, schema=schema) or []
            fk_map: dict[str, str] = {}
            for fk in fks:
                ref_table = fk.get("referred_table", "")
                ref_cols = fk.get("referred_columns") or []
                for idx, col_name in enumerate(fk.get("constrained_columns") or []):
                    target_col = ref_cols[idx] if idx < len(ref_cols) else ""
                    fk_map[col_name] = f"{ref_table}.{target_col}"

            quoted = engine.dialect.identifier_preparer.quote(table_name)
            row_count: int | None = None
            sample_rows: list[dict[str, Any]] = []
            try:
                row_count = conn.execute(text(f"SELECT COUNT(*) FROM {quoted}")).scalar()
                if include_samples:
                    sample_res = conn.execute(text(f"SELECT * FROM {quoted} LIMIT 3"))
                    col_keys = list(sample_res.keys())
                    for row in sample_res.fetchall():
                        sample_rows.append(
                            {k: _serialize_cell(v) for k, v in zip(col_keys, row)}
                        )
            except SQLAlchemyError:
                pass

            result_tables.append(
                {
                    "table": table_name,
                    "row_count": row_count,
                    "columns": [
                        {
                            "name": col["name"],
                            "type": str(col["type"]),
                            "nullable": bool(col.get("nullable", True)),
                            "primary_key": col["name"] in pk_cols,
                            "foreign_key": fk_map.get(col["name"]),
                        }
                        for col in cols
                    ],
                    "sample_rows": sample_rows,
                }
            )

    payload: dict[str, Any] = {
        "dialect": dialect,
        "tables": result_tables,
    }
    if missing:
        payload["missing_tables"] = missing
    return payload


def execute_readonly_sql_for_connection(
    connection_id: str,
    sql: str,
    max_rows: int = 100,
) -> dict[str, Any]:
    try:
        cleaned_sql = validate_readonly_sql(sql)
    except SqlValidationError as e:
        return {
            "error": str(e),
            "hint": "Use a single read-only SELECT or WITH statement.",
        }

    engine, dialect = get_engine_for_connection(connection_id)
    started = time.perf_counter()

    try:
        with engine.connect() as conn:
            result = conn.execute(text(cleaned_sql))
            columns = list(result.keys())
            fetched = result.fetchmany(max_rows + 1)
            truncated = len(fetched) > max_rows
            rows_slice = fetched[:max_rows]
            rows = [
                {col: _serialize_cell(val) for col, val in zip(columns, row)}
                for row in rows_slice
            ]

        elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
        return {
            "dialect": dialect,
            "columns": columns,
            "rows": rows,
            "row_count": len(rows),
            "truncated": truncated,
            "execution_ms": elapsed_ms,
        }
    except SQLAlchemyError as e:
        return {
            "error": str(e.__cause__ or e),
            "hint": "Verify table and column names using get_table_schema and retry.",
        }


def get_connection_overview(connection_id: str) -> dict[str, Any]:
    dsn, db_type, name = _resolve_dsn_for_connection(connection_id)
    schema_info = get_table_schema_for_connection(
        connection_id,
        list_tables_for_connection(connection_id),
        include_samples=False,
    )
    return {
        "connection_id": connection_id,
        "name": name,
        "db_type": db_type,
        "host_label": _extract_host_label(db_type, dsn),
        "dialect": schema_info["dialect"],
        "tables": schema_info["tables"],
    }
