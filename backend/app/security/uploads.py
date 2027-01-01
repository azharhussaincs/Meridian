import csv
import hashlib
import io
import json
import re
import uuid
from pathlib import PurePath

from pypdf import PdfReader
from pypdf.errors import PyPdfError

from app.core.config import get_settings
from app.core.errors import AppError

ALLOWED = {
    ".pdf": "application/pdf",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".json": "application/json",
}
MAX_PDF_PAGES = 200


def clean_filename(name: str | None) -> str:
    base = PurePath((name or "document").replace("\\", "/")).name
    return re.sub(r"[^\w.\- ]", "_", base)[:120] or "document"


def validate_upload(filename: str, data: bytes) -> str:
    """Checks extension, size and actual content. The browser-supplied content type is never trusted."""
    suffix = PurePath(filename).suffix.lower()
    if suffix not in ALLOWED:
        raise AppError(415, "unsupported_type", "Upload a PDF, TXT, CSV or JSON file")
    if not data:
        raise AppError(422, "empty_file", "The file is empty")
    if len(data) > get_settings().max_upload_mb * 1024 * 1024:
        raise AppError(413, "too_large", f"Files can be at most {get_settings().max_upload_mb} MB")
    if suffix == ".pdf":
        if not data.startswith(b"%PDF-"):
            raise AppError(415, "content_mismatch", "This file is not a valid PDF")
        try:
            reader = PdfReader(io.BytesIO(data))
            if reader.is_encrypted:
                raise AppError(422, "encrypted_pdf", "Password-protected PDFs cannot be processed")
            if len(reader.pages) > MAX_PDF_PAGES:
                raise AppError(422, "too_many_pages", f"PDFs can have at most {MAX_PDF_PAGES} pages")
        except (PyPdfError, ValueError, KeyError) as exc:
            raise AppError(422, "invalid_pdf", "This PDF could not be read") from exc
        return ALLOWED[suffix]
    if b"\x00" in data:
        raise AppError(415, "content_mismatch", "This file is not plain text")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise AppError(415, "content_mismatch", "Text files must be UTF-8 encoded") from exc
    try:
        if suffix == ".json":
            json.loads(text)
        elif suffix == ".csv" and not next(csv.reader(io.StringIO(text)), None):
            raise ValueError("no header")
    except (ValueError, csv.Error, RecursionError) as exc:
        raise AppError(422, "invalid_file", f"This is not a valid {suffix[1:].upper()} file") from exc
    return ALLOWED[suffix]


def store_upload(data: bytes) -> tuple[str, str]:
    """Stores under a random name, so a user-supplied name never reaches the filesystem."""
    directory = get_settings().upload_dir
    directory.mkdir(parents=True, exist_ok=True)
    key = uuid.uuid4().hex
    path = directory / key
    path.write_bytes(data)
    path.chmod(0o600)
    return key, hashlib.sha256(data).hexdigest()
