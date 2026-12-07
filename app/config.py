import json
from functools import lru_cache
from dotenv import load_dotenv
from pydantic import AliasChoices, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

# Populate os.environ early so LangChain/LangGraph pick up LANGSMITH_* variables.
load_dotenv()

class Settings(BaseSettings):
    """Load and validate environment variables from `.env`.

    - `extra="ignore"` lets `.env` keep legacy or additional keys without failing startup.
    - Uses AliasChoices to support alternative names (e.g. QDRANT_CLUSTER_ENDPOINT / QDRANT_URL).
    """

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # App Config

    APP_NAME: str = Field(default="Enterprise RAG")
    APP_VERSION: str = Field(default="1.0.0")
    APP_ENV: str = Field(default="development")
    DEBUG: bool = Field(default=True)
    API_PREFIX: str = Field(default="/api/v1")
    REQUEST_TIMEOUT: int = Field(default=30)
    USER_AGENT: str = Field(default="EnterpriseRAGBot/1.0")
    
    # Cookie Config

    COOKIE_SECURE: bool = Field(default=False)
    COOKIE_HTTPONLY: bool = Field(default=True)
    COOKIE_SAMESITE: str = Field(default="lax")

    # FRONTEND & CORS
    FRONTEND_URL: str = Field(default="http://localhost:5173")
    CORS_ORIGIN: str = Field(
        default="",
        validation_alias=AliasChoices("CORS_ORIGIN", "CORS_ORIGINS"),
    )

    @property
    def cors_origins(self) -> list[str]:
        """Parse configured CORS origins cleanly, always including FRONTEND_URL."""
        origins: list[str] = []
        raw = self.CORS_ORIGIN.strip()

        if raw:
            parsed: list[str] = []
            if raw.startswith("[") and raw.endswith("]"):
                try:
                    loaded = json.loads(raw)
                    if isinstance(loaded, list):
                        parsed = [str(item) for item in loaded]
                except json.JSONDecodeError:
                    parsed = [part for part in raw[1:-1].split(",")]
            else:
                parsed = [part for part in raw.split(",")]

            for item in parsed:
                cleaned = item.strip().strip("\"'").rstrip("/")
                if cleaned and cleaned not in origins:
                    origins.append(cleaned)

        frontend = self.FRONTEND_URL.strip().rstrip("/")
        if frontend and frontend not in origins:
            origins.append(frontend)

        if self.APP_ENV.lower() in {"development", "dev", "local"}:
            for dev_origin in (
                "http://localhost:5173",
                "http://localhost:5174",
                "http://127.0.0.1:5173",
                "http://127.0.0.1:5174",
            ):
                if dev_origin not in origins:
                    origins.append(dev_origin)

        return origins

    # Loggin Config
    LOG_FILE_ENABLED: bool = Field(default=True)
    LOG_FILE_PATH: str = Field(default="logs/app.log")
    LOG_MAX_BYTES: int = Field(default=20 * 1024 * 1024)  # 20MB
    LOG_BACKUP_COUNT: int = Field(default=5)
    LOGFIRE_TOKEN: str = Field(default="")
    ENABLE_LOGFIRE: bool = Field(default=True)

    # Database & Redis
    DATABASE_URL: str = Field(
        default="",
        validation_alias=AliasChoices("DATABASE_URL", "NEON_DB_URL"),
    )

    # LLM Config

    AZURE_OPENAI_MODEL: str = Field(default="") 
    AZURE_OPENAI_ENDPOINT: str = Field(default="")
    AZURE_OPENAI_API_KEY: str = Field(default="")
    AZURE_OPENAI_API_VERSION: str = Field(default="")    

    # LangSmith Config
    LANGSMITH_TRACING: bool = Field(default=False)
    LANGSMITH_ENDPOINT: str = Field(default="")
    LANGSMITH_API_KEY: str = Field(default="")
    LANGSMITH_PROJECT: str = Field(default="")
    LANGSMITH_AGENT_ID: str = Field(default="")
    LANGSMITH_AGENT_ENVIRONMENT: str = Field(default="")


@lru_cache
def get_settings() -> Settings:
    return Settings()


config = get_settings()
