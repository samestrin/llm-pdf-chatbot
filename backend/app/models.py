"""A preset's text models and a visitor's checked chat-model choice."""

import logging
from dataclasses import dataclass
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.credentials import Credentials, _bad, _base_url, request_credentials

LIST_TIMEOUT_SECONDS = 10.0
UNCHECKED_NOTE = "text output not checked"

log = logging.getLogger(__name__)
router = APIRouter()


@dataclass(frozen=True)
class ModelList:
    default: str
    models: list[str]
    note: str | None


def _http_client(**kwargs) -> httpx.Client:
    return httpx.Client(**kwargs)


def _output_modalities(entry: dict[str, Any]) -> Any:
    if "output_modalities" in entry:
        return entry["output_modalities"]
    architecture = entry.get("architecture")
    return architecture.get("output_modalities") if isinstance(architecture, dict) else None


def text_models(entries: list[Any]) -> tuple[list[str], str | None]:
    entries = [
        entry
        for entry in entries
        if isinstance(entry, dict) and isinstance(entry.get("id"), str) and entry["id"]
    ]
    checked = any(_output_modalities(entry) is not None for entry in entries)
    ids = []
    for entry in entries:
        modalities = _output_modalities(entry)
        if checked and not (isinstance(modalities, list) and "text" in modalities):
            continue
        if entry["id"] not in ids:
            ids.append(entry["id"])
    return ids, None if checked else UNCHECKED_NOTE


def _unavailable() -> HTTPException:
    return HTTPException(status_code=502, detail="model_list_unavailable")


def fetch_model_list(credentials: Credentials) -> ModelList:
    preset = credentials.preset
    try:
        with _http_client(timeout=LIST_TIMEOUT_SECONDS) as client:
            response = client.get(
                f"{_base_url(preset).rstrip('/')}/models",
                headers={"Authorization": f"Bearer {credentials.secret}"},
            )
    except httpx.HTTPError as exc:
        log.warning("model list for %s failed: %s", preset.id, type(exc).__name__)
        raise _unavailable() from None
    if response.status_code != 200:
        log.warning("model list for %s answered HTTP %s", preset.id, response.status_code)
        raise _unavailable()
    try:
        data = response.json()["data"]
    except (ValueError, TypeError, KeyError):
        data = None
    if not isinstance(data, list):
        log.warning("model list for %s was not a list", preset.id)
        raise _unavailable()

    ids, note = text_models(data)
    default = preset.chat_model
    ordered = [default, *sorted(model for model in ids if model != default)]
    return ModelList(default=default, models=ordered, note=note)


def validate_model_choice(credentials: Credentials | None) -> None:
    """Refuse an unchecked custom model before the chat route starts any model work."""
    if credentials is None or credentials.model_name is None:
        return
    choice = credentials.model_name
    if choice == credentials.preset.chat_model:
        return
    listed = fetch_model_list(credentials)
    if choice not in listed.models:
        raise _bad(f"model_not_listed: {choice} is not in {credentials.preset.label}'s model list")


class ListedModel(BaseModel):
    id: str = Field(description="Model id to send in `X-Model-Name`")


class ModelListResponse(BaseModel):
    default: str = Field(description="The preset's default and recommended chat model")
    models: list[ListedModel] = Field(
        description="Text-output models sorted by id, with the default first even when unlisted"
    )
    note: str | None = Field(
        description="`text output not checked` when the provider gives no output modalities"
    )


@router.post(
    "/models",
    summary="List the preset's chat models",
    responses={
        400: {"description": "Bad credentials, or `model_not_allowed_with_code` for a demo code"},
        502: {"description": "`model_list_unavailable`: the provider's list could not be read"},
    },
)
def list_models(
    credentials: Annotated[Credentials | None, Depends(request_credentials)],
) -> ModelListResponse:
    if credentials is None:
        raise _bad("X-Model-Preset and X-Model-Key are required")
    if credentials.preset.kind == "demo":
        raise _bad("model_not_allowed_with_code")
    listed = fetch_model_list(credentials)
    return ModelListResponse(
        default=listed.default,
        models=[ListedModel(id=model) for model in listed.models],
        note=listed.note,
    )
