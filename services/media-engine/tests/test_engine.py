import os
from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)
TOKEN = os.getenv("INTERNAL_SERVICE_TOKEN", "change-me-internal-service-token")


def test_healthz():
    res = client.get("/healthz")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_transcode_pipeline_success_and_invalid_container():
    ok = client.post(
        "/v1/process/transcode",
        headers={"X-Internal-Token": TOKEN},
        json={
            "jobId": "job-1",
            "assetId": "asset-1",
            "contentId": "content-1",
            "storageKey": "masters/content-1/master.mp4",
            "idempotencyKey": "idem-1",
            "durationSeconds": 4200,
        },
    )
    assert ok.status_code == 200
    body = ok.json()
    assert len(body["renditions"]) == 3
    assert body["renditions"][0]["profile"] == "1080p"

    bad = client.post(
        "/v1/process/transcode",
        headers={"X-Internal-Token": TOKEN},
        json={
            "jobId": "job-2",
            "assetId": "asset-2",
            "contentId": "content-1",
            "storageKey": "masters/content-1/malware.exe",
            "idempotencyKey": "idem-2",
        },
    )
    assert bad.status_code == 400


def test_recommendations_cold_start_and_personalized():
    catalog = [
        {
            "id": "1",
            "slug": "a",
            "title": "Arctic Pulse",
            "category": "Sci-Fi & Thriller",
            "tags": ["arctic", "orbital"],
            "release_year": 2026,
        },
        {
            "id": "2",
            "slug": "b",
            "title": "Glass Craft",
            "category": "Documentary",
            "tags": ["craft"],
            "release_year": 2025,
        },
    ]

    cold = client.post(
        "/v1/recommendations/rank",
        json={"userId": "new-user", "catalog": catalog, "watchHistory": []},
    )
    assert cold.status_code == 200
    assert cold.json()["strategy"] == "cold_start_editorial_trending"

    warm = client.post(
        "/v1/recommendations/rank",
        json={
            "userId": "warm-user",
            "catalog": catalog,
            "watchHistory": [
                {"content_id": "2", "position_seconds": 3500, "duration_seconds": 3600, "completed": True}
            ],
        },
    )
    assert warm.status_code == 200
    assert warm.json()["strategy"] == "personalized_hybrid_affinity"
    assert warm.json()["recommendations"][0]["id"] == "1"


def test_benchmark_endpoint():
    res = client.get("/v1/benchmark?iterations=50")
    assert res.status_code == 200
    assert res.json()["iterations"] == 50


def test_viewing_analytics_endpoint():
    empty = client.post("/v1/analytics/viewing", json={"catalog": [], "watchHistory": []})
    assert empty.status_code == 200
    assert empty.json()["totalSessions"] == 0

    populated = client.post(
        "/v1/analytics/viewing",
        json={
            "catalog": [
                {
                    "id": "1",
                    "slug": "meridian-zero",
                    "title": "Meridian Zero",
                    "category": "Sci-Fi & Thriller",
                }
            ],
            "watchHistory": [
                {"content_id": "1", "position_seconds": 3600, "duration_seconds": 3600, "completed": True}
            ],
        },
    )
    assert populated.status_code == 200
    body = populated.json()
    assert body["completedCount"] == 1
    assert body["completionRatePct"] == 100.0
    assert body["totalWatchMinutes"] == 60.0
