"""The provider model list and the visitor's chat-model choice."""

import importlib
import json
import logging

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine

from app.credentials import client_for
from app.main import create_app

FAKE_KEY = "sk-planted-FAKE-KEY-0123456789abcdef"
FAKE_CODE = "sk-demo-PLANTED-CODE-fedcba9876543210"
SYNTHETIC = {"X-Model-Preset": "synthetic", "X-Model-Key": FAKE_KEY}
SYNTHETIC_MODELS = [
    {"id": "syn:large:vision", "output_modalities": ["text"]},
    {
        "id": "hf:nomic-ai/nomic-embed-text-v1.5",
        "output_modalities": ["embeddings"],
    },
    {"id": "syn:small:text", "output_modalities": ["text"]},
    {"id": "syn:large:text", "output_modalities": ["text"]},
]
OPENROUTER_MODELS = [
    {
        "id": "qwen/qwen3.7-flash",
        "architecture": {"output_modalities": ["text"]},
    },
    {
        "id": "openai/text-embedding-3-small",
        "architecture": {"output_modalities": ["embeddings"]},
    },
    {
        "id": "google/gemini-image",
        "architecture": {"output_modalities": ["image", "text"]},
    },
    {
        "id": "black-forest-labs/flux",
        "architecture": {"output_modalities": ["image"]},
    },
]
OPENAI_MODELS = [
    {"id": "text-embedding-3-small"},
    {"id": "gpt-5-nano"},
    {"id": "gpt-5-mini"},
]


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path))
    engine = create_engine(f"sqlite:///{tmp_path}/test.db")
    with TestClient(create_app(engine)) as test_client:
        yield test_client


class FakeProvider:
    def __init__(self, monkeypatch):
        self.models = SYNTHETIC_MODELS
        self.status = 200
        self.body = None
        self.error = None
        self.requests = []
        self.timeouts = []
        models = importlib.import_module("app.models")
        real_client = httpx.Client

        def factory(**kwargs):
            self.timeouts.append(kwargs["timeout"])
            return real_client(transport=httpx.MockTransport(self.answer), **kwargs)

        monkeypatch.setattr(models, "_http_client", factory)

    def answer(self, request):
        self.requests.append(request)
        if self.error is not None:
            raise self.error
        if self.body is not None:
            body = self.body
        else:
            body = json.dumps({"data": self.models}).encode()
        return httpx.Response(self.status, content=body)


@pytest.fixture
def provider(monkeypatch):
    return FakeProvider(monkeypatch)


def capture_chat_client(monkeypatch):
    answer = importlib.import_module("app.answer")
    seen = {}

    def capture(*args, **kwargs):
        credentials = kwargs["credentials"]
        client = client_for(credentials)
        try:
            seen.update(
                fast=client.config.fast_model,
                reasoning=client.config.reasoning_model,
                embedding=client.config.embedding_model,
            )
        finally:
            client.close()
        return iter(())

    monkeypatch.setattr(answer, "chat_events", capture)
    return seen


def chat(client, headers):
    return client.post("/collections/papers/chat", json={"question": "How far?"}, headers=headers)


def test_models_route_requires_a_preset_and_key(client):
    response = client.post("/models")

    assert response.status_code == 400
    assert "X-Model-Preset" in response.json()["detail"]
    assert "X-Model-Key" in response.json()["detail"]


def test_synthetic_list_has_the_default_first_and_no_embedding_models(client, provider):
    response = client.post("/models", headers=SYNTHETIC)

    assert response.status_code == 200
    assert response.json() == {
        "default": "syn:small:text",
        "models": [
            {"id": "syn:small:text"},
            {"id": "syn:large:text"},
            {"id": "syn:large:vision"},
        ],
        "note": None,
    }
    [request] = provider.requests
    assert str(request.url) == "https://api.synthetic.new/openai/v1/models"
    assert request.headers["Authorization"] == f"Bearer {FAKE_KEY}"


def test_an_unlisted_default_is_still_returned_first(client, provider):
    provider.models = [m for m in SYNTHETIC_MODELS if m["id"] != "syn:small:text"]

    response = client.post("/models", headers=SYNTHETIC)

    assert response.status_code == 200
    assert response.json()["default"] == "syn:small:text"
    assert [m["id"] for m in response.json()["models"]] == [
        "syn:small:text",
        "syn:large:text",
        "syn:large:vision",
    ]


def test_openrouter_list_reads_nested_modalities_and_drops_non_text_output(client, provider):
    provider.models = OPENROUTER_MODELS

    response = client.post(
        "/models", headers={"X-Model-Preset": "openrouter", "X-Model-Key": FAKE_KEY}
    )

    assert response.json() == {
        "default": "qwen/qwen3.7-flash",
        "models": [{"id": "qwen/qwen3.7-flash"}, {"id": "google/gemini-image"}],
        "note": None,
    }


@pytest.mark.parametrize(
    "preset, default",
    [("openai", "gpt-5-nano"), ("alibaba", "qwen-flash")],
)
def test_a_list_without_modality_data_is_returned_whole_with_a_note(
    client, provider, preset, default
):
    provider.models = OPENAI_MODELS

    response = client.post("/models", headers={"X-Model-Preset": preset, "X-Model-Key": FAKE_KEY})

    assert response.status_code == 200
    assert response.json() == {
        "default": default,
        "models": [
            {"id": default},
            *[
                {"id": model}
                for model in sorted(m["id"] for m in OPENAI_MODELS)
                if model != default
            ],
        ],
        "note": "text output not checked",
    }


def test_the_list_call_has_a_ten_second_timeout(client, provider):
    client.post("/models", headers=SYNTHETIC)

    assert provider.timeouts == [10.0]


@pytest.mark.parametrize(
    "failure",
    [
        {"status": 500},
        {"body": b"not json"},
        {"body": b'{"data":"not a list"}'},
        {"error": httpx.ConnectError("went away")},
        {"error": httpx.ReadTimeout("too slow")},
    ],
)
def test_a_failed_list_is_a_plain_502(client, provider, failure):
    for name, value in failure.items():
        setattr(provider, name, value)

    response = client.post("/models", headers=SYNTHETIC)

    assert response.status_code == 502
    assert response.json() == {"detail": "model_list_unavailable"}


def test_a_demo_code_cannot_list_models(client, monkeypatch, provider):
    monkeypatch.setenv("DEMO_GATEWAY_URL", "http://gateway.internal/v1")

    response = client.post("/models", headers={"X-Demo-Code": FAKE_CODE})

    assert response.status_code == 400
    assert response.json() == {"detail": "model_not_allowed_with_code"}
    assert provider.requests == []


def test_a_listed_custom_model_changes_chat_but_not_embedding(client, provider, monkeypatch):
    seen = capture_chat_client(monkeypatch)

    response = chat(client, {**SYNTHETIC, "X-Model-Name": "syn:large:text"})

    assert response.status_code == 200
    assert seen == {
        "fast": "syn:large:text",
        "reasoning": "syn:large:text",
        "embedding": None,
    }
    assert len(provider.requests) == 1


def test_a_custom_openai_model_keeps_its_embedding_model(client, provider, monkeypatch):
    provider.models = OPENAI_MODELS
    seen = capture_chat_client(monkeypatch)
    headers = {
        "X-Model-Preset": "openai",
        "X-Model-Key": FAKE_KEY,
        "X-Model-Name": "gpt-5-mini",
    }

    response = chat(client, headers)

    assert response.status_code == 200
    assert seen == {
        "fast": "gpt-5-mini",
        "reasoning": "gpt-5-mini",
        "embedding": "text-embedding-3-small",
    }


def test_an_unlisted_model_is_refused_before_chat(client, provider, monkeypatch):
    capture_chat_client(monkeypatch)

    response = chat(client, {**SYNTHETIC, "X-Model-Name": "made-up/model"})

    assert response.status_code == 400
    assert response.json() == {
        "detail": "model_not_listed: made-up/model is not in Synthetic's model list"
    }
    assert len(provider.requests) == 1


def test_an_embedding_only_model_is_not_a_valid_chat_choice(client, provider, monkeypatch):
    capture_chat_client(monkeypatch)
    model = "hf:nomic-ai/nomic-embed-text-v1.5"

    response = chat(client, {**SYNTHETIC, "X-Model-Name": model})

    assert response.status_code == 400
    assert "model_not_listed" in response.json()["detail"]


def test_a_failed_list_refuses_a_custom_model_before_chat(client, provider, monkeypatch):
    capture_chat_client(monkeypatch)
    provider.status = 503

    response = chat(client, {**SYNTHETIC, "X-Model-Name": "syn:large:text"})

    assert response.status_code == 502
    assert response.json() == {"detail": "model_list_unavailable"}
    assert len(provider.requests) == 1


def test_the_default_model_needs_no_list_call(client, provider, monkeypatch):
    seen = capture_chat_client(monkeypatch)
    provider.status = 500

    response = chat(client, {**SYNTHETIC, "X-Model-Name": "syn:small:text"})

    assert response.status_code == 200
    assert seen["fast"] == seen["reasoning"] == "syn:small:text"
    assert provider.requests == []


@pytest.mark.parametrize("headers", [{}, {"X-Model-Preset": "synthetic"}])
def test_a_model_name_without_a_key_is_never_ignored(client, provider, headers):
    response = chat(client, {**headers, "X-Model-Name": "syn:large:text"})

    assert response.status_code == 400
    assert "X-Model-Name" in response.json()["detail"]
    assert "X-Model-Key" in response.json()["detail"]
    assert provider.requests == []


def test_a_model_name_with_a_demo_code_is_refused(client, monkeypatch, provider):
    monkeypatch.setenv("DEMO_GATEWAY_URL", "http://gateway.internal/v1")

    response = chat(
        client,
        {"X-Demo-Code": FAKE_CODE, "X-Model-Name": "syn:large:text"},
    )

    assert response.status_code == 400
    assert response.json() == {"detail": "model_not_allowed_with_code"}
    assert provider.requests == []


@pytest.mark.parametrize(
    "route, outcome, expected",
    [
        ("models", "success", 200),
        ("models", "error echo", 502),
        ("chat", "success", 200),
        ("chat", "error echo", 502),
        ("chat", "unlisted", 400),
    ],
)
def test_the_planted_key_is_absent_from_model_route_responses_and_logs(
    client, provider, caplog, monkeypatch, route, outcome, expected
):
    caplog.set_level(logging.DEBUG)
    if outcome == "error echo":
        provider.status = 401
        provider.body = json.dumps({"error": f"bad key {FAKE_KEY}"}).encode()
    headers = dict(SYNTHETIC)
    if route == "chat":
        capture_chat_client(monkeypatch)
        headers["X-Model-Name"] = "made-up/model" if outcome == "unlisted" else "syn:large:text"

    response = (
        client.post("/models", headers=headers) if route == "models" else chat(client, headers)
    )

    assert response.status_code == expected
    assert FAKE_KEY not in response.text
    assert FAKE_KEY not in caplog.text
