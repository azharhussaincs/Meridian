"""One interface over hosted and local LLMs. Every provider returns an instance of the requested schema or raises."""

import json
import logging
import re
import time
from collections.abc import Callable
from contextvars import ContextVar
from functools import lru_cache
from threading import Lock
from typing import Protocol, TypeVar

import anthropic
import httpx
from pydantic import BaseModel, ValidationError

from app.core.config import get_settings

log = logging.getLogger(__name__)
T = TypeVar("T", bound=BaseModel)
MAX_TOKENS = 4000


# Each worker reports aggregate progress only. Unvalidated model text stays private.
progress: ContextVar[Callable[[dict], None] | None] = ContextVar("progress", default=None)


class ProviderError(Exception):
    """Safe to show to a user: never contains prompt or patient text."""


class Provider(Protocol):
    name: str
    model: str
    external: bool

    def generate(self, system: str, user: str, schema: type[T]) -> T: ...


def _parse(text: str, schema: type[T]) -> T:
    text = text.strip()
    if fenced := re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.S):
        text = fenced[1]
    elif not text.startswith("{") and "{" in text:
        text = text[text.index("{") : text.rindex("}") + 1]
    try:
        return schema.model_validate_json(text)
    except ValidationError as exc:
        raise ProviderError("The language model returned a response in an unexpected format") from exc


class AnthropicProvider:
    name, external = "anthropic", True

    def __init__(self, api_key: str, model: str, timeout: float, http_client: object | None = None):
        self.model = model
        self._client = anthropic.Anthropic(
            api_key=api_key, timeout=timeout, max_retries=2, http_client=http_client
        )

    def generate(self, system: str, user: str, schema: type[T]) -> T:
        try:
            response = self._client.beta.messages.parse(
                model=self.model, max_tokens=16000, system=system, messages=[{"role": "user", "content": user}],
                output_format=schema, output_config={"effort": "medium"},
                # A request declined by a safety classifier is retried by the API on a fallback model.
                betas=["server-side-fallback-2026-07-01"], extra_body={"fallbacks": "default"},
            )  # fmt: skip
        except (ValidationError, json.JSONDecodeError) as exc:
            raise ProviderError("Claude returned a response in an unexpected format") from exc
        except anthropic.AuthenticationError as exc:
            raise ProviderError("The Anthropic API key was rejected") from exc
        except anthropic.RateLimitError as exc:
            raise ProviderError("The Anthropic API rate limit was reached") from exc
        except anthropic.APIStatusError as exc:
            raise ProviderError(f"The Anthropic API returned an error ({exc.status_code})") from exc
        except anthropic.APIConnectionError as exc:
            raise ProviderError("The Anthropic API could not be reached") from exc
        if response.stop_reason != "end_turn" or response.parsed_output is None:
            raise ProviderError(f"Claude returned no usable output ({response.stop_reason})")
        return response.parsed_output


class _HttpProvider:
    name = ""

    def __init__(self, timeout: float, transport: httpx.BaseTransport | None = None):
        self._timeout = timeout
        self._http = httpx.Client(timeout=httpx.Timeout(timeout, connect=5), transport=transport)

    def _post(self, url: str, body: dict, headers: dict | None = None) -> dict:
        try:
            response = self._http.post(url, json=body, headers=headers)
            response.raise_for_status()
            return response.json()
        except httpx.TimeoutException as exc:
            raise ProviderError(f"{self.name} did not respond in time") from exc
        except httpx.HTTPStatusError as exc:
            raise ProviderError(f"{self.name} returned an error ({exc.response.status_code})") from exc
        except (httpx.HTTPError, ValueError) as exc:
            raise ProviderError(f"{self.name} could not be reached") from exc


class OpenAIProvider(_HttpProvider):
    name, external = "openai", True

    def __init__(
        self, api_key: str, model: str, timeout: float, transport: httpx.BaseTransport | None = None
    ):
        super().__init__(timeout, transport)
        self.model, self._key = model, api_key

    def generate(self, system: str, user: str, schema: type[T]) -> T:
        body = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "response_format": {
                "type": "json_schema",
                "json_schema": {"name": schema.__name__, "schema": schema.model_json_schema()},
            },
        }
        data = self._post(
            "https://api.openai.com/v1/chat/completions", body, {"Authorization": f"Bearer {self._key}"}
        )
        content = data["choices"][0]["message"].get("content") if data.get("choices") else None
        if not content:
            raise ProviderError("OpenAI returned no usable output")
        return _parse(content, schema)


class OllamaProvider(_HttpProvider):
    name, external = "ollama", False

    def __init__(
        self, base_url: str, model: str, timeout: float, transport: httpx.BaseTransport | None = None
    ):
        super().__init__(timeout, transport)
        self.model, self._url = model, base_url.rstrip("/")

    def available(self) -> bool:
        try:
            tags = self._http.get(f"{self._url}/api/tags", timeout=2).json()["models"]
            return any(m["name"] == self.model for m in tags)
        except (httpx.HTTPError, KeyError, ValueError):
            return False

    def generate(self, system: str, user: str, schema: type[T]) -> T:
        body = {
            "model": self.model,
            "stream": True,
            "format": schema.model_json_schema(),
            "keep_alive": "30m",
            "options": {"temperature": 0, "num_ctx": 8192, "num_predict": 900},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        }
        started = time.monotonic()
        report = progress.get()
        chunks: list[str] = []
        metrics: dict = {}
        last_update = started
        try:
            with self._http.stream("POST", f"{self._url}/api/chat", json=body) as response:
                response.raise_for_status()
                done = False
                for line in response.iter_lines():
                    if not line:
                        continue
                    packet = json.loads(line)
                    now = time.monotonic()
                    if now - started > self._timeout:
                        raise ProviderError("The local model exceeded its time limit")
                    if packet.get("error"):
                        raise ProviderError("The local model reported an error")
                    piece = packet.get("message", {}).get("content")
                    if piece:
                        chunks.append(piece)
                        metrics.setdefault("first_token_ms", round((now - started) * 1000))
                    # Also accept providers returning a single application/json object.
                    done = packet.get(
                        "done", response.headers.get("content-type", "").startswith("application/json")
                    )
                    if done:
                        for field in ("load", "prompt_eval", "eval", "total"):
                            if (ns := packet.get(field + "_duration")) is not None:
                                metrics[field + "_ms"] = round(ns / 1_000_000)
                        metrics["prompt_tokens"] = packet.get("prompt_eval_count")
                        metrics["output_tokens"] = packet.get("eval_count")
                    if report and (done or len(chunks) == 1 or now - last_update >= 4):
                        report({**metrics, "chunks": len(chunks)})
                        last_update = now
                    if done:
                        break
                if not done:
                    raise ProviderError("The local model stream ended early")
        except httpx.TimeoutException as exc:
            raise ProviderError("The local model timed out") from exc
        except (httpx.HTTPError, ValueError, TypeError, AttributeError) as exc:
            raise ProviderError("The local model stream could not be read") from exc
        return _parse("".join(chunks), schema)


class HuggingFaceProvider:
    name, external = "huggingface", False
    _lock = Lock()

    def __init__(self, model: str):
        self.model = model

    @lru_cache  # noqa: B019 - providers live for the life of the process
    def _pipeline(self):
        from transformers import pipeline

        return pipeline("text-generation", model=self.model, device="cpu")

    def generate(self, system: str, user: str, schema: type[T]) -> T:
        prompt = f"{system}\n\nReply with one JSON object matching this schema:\n{json.dumps(schema.model_json_schema())}"
        try:
            with self._lock:
                out = self._pipeline()(
                    [{"role": "system", "content": prompt}, {"role": "user", "content": user}],
                    max_new_tokens=1200, do_sample=False, return_full_text=False,
                )  # fmt: skip
        except Exception as exc:
            raise ProviderError("The local Hugging Face model could not run") from exc
        text = out[0]["generated_text"]
        return _parse(text if isinstance(text, str) else text[-1]["content"], schema)


@lru_cache
def _instances() -> dict[str, Provider]:
    s = get_settings()
    found: dict[str, Provider] = {}
    if s.anthropic_api_key:
        found["anthropic"] = AnthropicProvider(s.anthropic_api_key, s.anthropic_model, s.llm_timeout_seconds)
    if s.openai_api_key and s.openai_model:
        found["openai"] = OpenAIProvider(s.openai_api_key, s.openai_model, s.llm_timeout_seconds)
    found["ollama"] = OllamaProvider(s.ollama_base_url, s.ollama_model, s.ollama_timeout_seconds)
    if s.hf_model:
        found["huggingface"] = HuggingFaceProvider(s.hf_model)
    return found


_cache: tuple[float, Provider | None, str | None] = (0.0, None, None)


def select_provider() -> tuple[Provider | None, str | None]:
    """The provider to use, or None with a reason to show the user."""
    global _cache
    if time.monotonic() - _cache[0] < 30 and _cache[0]:
        return _cache[1], _cache[2]
    provider, reason = _select()
    _cache = (time.monotonic(), provider, reason)
    return provider, reason


def _select() -> tuple[Provider | None, str | None]:
    s = get_settings()
    if s.llm_provider == "offline":
        return None, "Offline mode is on, so no language model was used."
    order = ["anthropic", "openai", "ollama", "huggingface"] if s.llm_provider == "auto" else [s.llm_provider]
    blocked = False
    for name in order:
        provider = _instances().get(name)
        if provider is None:
            continue
        if provider.external and not s.allow_external_llm:
            blocked = True
            continue
        if isinstance(provider, OllamaProvider) and not provider.available():
            continue
        return provider, None
    if blocked:
        return None, "A hosted model is configured, but sending records to external providers is turned off."
    return None, "No language model is available."
