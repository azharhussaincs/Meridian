from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=REPO_ROOT / ".env", extra="ignore", env_ignore_empty=True)

    environment: Literal["development", "test", "production"] = "development"
    database_url: str
    redis_url: str = "redis://127.0.0.1:6390/0"

    jwt_secret: str
    access_token_minutes: int = 15
    refresh_token_days: int = 7
    cookie_secure: bool = True
    cors_origins: str = "http://localhost:5180"
    login_rate_limit: int = 10
    api_rate_limit: int = 600
    ai_rate_limit: int = 30
    demo_user_password: str | None = None
    # A short sign-in for class demonstrations on one computer. Refused in production.
    demo_admin_username: str = "admin"
    demo_admin_password: str | None = None

    llm_provider: Literal["auto", "anthropic", "openai", "ollama", "huggingface", "offline"] = "auto"
    allow_external_llm: bool = False
    anthropic_api_key: str | None = None
    anthropic_model: str = "claude-opus-5-6"
    openai_api_key: str | None = None
    openai_model: str | None = None
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "qwen2.5:7b"
    hf_model: str | None = None
    llm_timeout_seconds: float = 120
    ollama_timeout_seconds: float = 900

    embedding_provider: Literal["sentence-transformers", "hashing"] = "sentence-transformers"
    embedding_model: str = "sentence-transformers/all-MiniLM-L6-v2"

    upload_dir: Path = REPO_ROOT / "backend" / "uploads"
    max_upload_mb: int = 10
    models_dir: Path = REPO_ROOT / "models"
    data_dir: Path = REPO_ROOT / "data"
    tasks_eager: bool = False

    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_from: str = "no-reply@example.test"
    public_app_url: str = "http://localhost:5180"
    error_webhook_url: str | None = None

    @model_validator(mode="after")
    def validate_secrets(self) -> "Settings":
        if len(self.jwt_secret) < 32:
            raise ValueError("JWT_SECRET must be at least 32 characters")
        if self.environment == "production":
            if not self.cookie_secure:
                raise ValueError("COOKIE_SECURE must be true in production")
            if "change-me" in self.database_url:
                raise ValueError("Replace the example database password in production")
            if self.demo_admin_password:
                raise ValueError(
                    "Remove DEMO_ADMIN_PASSWORD in production and give the administrator a strong password"
                )
        return self

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
