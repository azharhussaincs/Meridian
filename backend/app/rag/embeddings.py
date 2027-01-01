import hashlib
import logging
import re
from functools import lru_cache
from threading import Lock

import numpy as np

from app.core.config import get_settings

log = logging.getLogger(__name__)
HASH_DIM = 512
HASH_NAME = "hashing-512"
_lock = Lock()


@lru_cache
def _sentence_model():
    from sentence_transformers import SentenceTransformer

    name = get_settings().embedding_model
    try:
        return SentenceTransformer(name, device="cpu", local_files_only=True)
    except Exception:
        return SentenceTransformer(name, device="cpu")


@lru_cache
def active_name() -> str:
    """Name stored with every vector, so vectors from different models are never compared."""
    settings = get_settings()
    if settings.embedding_provider == "hashing":
        return HASH_NAME
    try:
        with _lock:
            _sentence_model()
        return settings.embedding_model
    except Exception as exc:
        log.warning(
            "embedding model unavailable; using lexical hashing", extra={"error_type": type(exc).__name__}
        )
        return HASH_NAME


def tokens(text: str) -> list[str]:
    return [t[:-1] if len(t) > 4 and t.endswith("s") else t for t in re.findall(r"[a-z0-9]+", text.lower())]


def _hash_embed(texts: list[str]) -> np.ndarray:
    out = np.zeros((len(texts), HASH_DIM), dtype=np.float32)
    for i, text in enumerate(texts):
        for token in tokens(text):
            digest = hashlib.blake2b(token.encode(), digest_size=8).digest()
            out[i, int.from_bytes(digest[:4]) % HASH_DIM] += 1 if digest[4] & 1 else -1
    return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-9)


def embed(texts: list[str]) -> np.ndarray:
    if active_name() == HASH_NAME:
        return _hash_embed(texts)
    with _lock:
        vectors = _sentence_model().encode(
            texts, normalize_embeddings=True, batch_size=64, show_progress_bar=False
        )
    return np.asarray(vectors, dtype=np.float32)


def warm_up() -> None:
    try:
        embed(["warm up"])
    except Exception as exc:
        log.warning("embedding warm-up failed", extra={"error_type": type(exc).__name__})
