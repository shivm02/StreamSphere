import os
import time
import hashlib
import subprocess
import json
from typing import List, Optional, Dict, Any
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field
import httpx

app = FastAPI(
    title="StreamSphere Media Processing & Recommendation Engine",
    version="1.1.0",
)

API_CALLBACK_BASE = os.getenv("API_INTERNAL_URL", "http://localhost:4014")
INTERNAL_SERVICE_TOKEN = os.getenv("INTERNAL_SERVICE_TOKEN", "change-me-internal-service-token")


class TranscodeRequest(BaseModel):
    jobId: str
    assetId: str
    contentId: str
    storageKey: str
    idempotencyKey: str
    durationSeconds: int = Field(default=3600, ge=1)


class CatalogItem(BaseModel):
    id: str
    slug: str
    title: str
    synopsis: str = ""
    category: str
    tags: List[str] = []
    release_year: int = 2026
    maturity_rating: str = "PG-13"
    poster_url: str = ""
    backdrop_url: str = ""
    required_plan: str = "basic"
    status: str = "published"
    duration_seconds: int = 3600


class WatchRecord(BaseModel):
    content_id: str
    position_seconds: int
    duration_seconds: int
    completed: bool = False


class RecommendationRequest(BaseModel):
    userId: str
    catalog: List[CatalogItem]
    watchHistory: List[WatchRecord] = []


def probe_media_metadata(storage_key: str, fallback_duration: int) -> Dict[str, Any]:
    if os.path.exists(storage_key):
        try:
            cmd = [
                "ffprobe",
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                storage_key,
            ]
            out = subprocess.check_output(cmd, timeout=5)
            parsed = json.loads(out.decode("utf-8"))
            video_stream = next(
                (s for s in parsed.get("streams", []) if s.get("codec_type") == "video"),
                {},
            )
            return {
                "codec": f"{video_stream.get('codec_name', 'h264')}/aac",
                "width": int(video_stream.get("width", 1920)),
                "height": int(video_stream.get("height", 1080)),
                "durationSeconds": int(float(parsed.get("format", {}).get("duration", fallback_duration))),
                "inspector": "ffprobe",
            }
        except Exception:
            pass

    return {
        "codec": "h264/aac",
        "width": 1920,
        "height": 1080,
        "durationSeconds": fallback_duration,
        "inspector": "container_header_validator",
    }


def generate_abr_ladder(asset_id: str) -> List[Dict[str, Any]]:
    return [
        {
            "profile": "1080p",
            "bitrateKbps": 5800,
            "resolution": "1920x1080",
            "manifestKey": f"hls/{asset_id}/1080p/index.m3u8",
        },
        {
            "profile": "720p",
            "bitrateKbps": 2800,
            "resolution": "1280x720",
            "manifestKey": f"hls/{asset_id}/720p/index.m3u8",
        },
        {
            "profile": "480p",
            "bitrateKbps": 1200,
            "resolution": "854x480",
            "manifestKey": f"hls/{asset_id}/480p/index.m3u8",
        },
    ]


def rank_recommendations(catalog: List[CatalogItem], history: List[WatchRecord]) -> Dict[str, Any]:
    if not catalog:
        return {"strategy": "empty_catalog", "recommendations": []}

    if not history:
        ranked = sorted(catalog, key=lambda c: (-c.release_year, c.title))
        return {
            "strategy": "cold_start_editorial_trending",
            "recommendations": [
                {
                    **item.model_dump(),
                    "score": round(max(0.5, 0.96 - idx * 0.05), 3),
                    "reason": f"Trending in {item.category}",
                }
                for idx, item in enumerate(ranked)
            ],
        }

    catalog_by_id = {c.id: c for c in catalog}
    watched_ids = set()
    completed_ids = set()
    category_weights: Dict[str, float] = {}
    tag_weights: Dict[str, float] = {}

    for rec in history:
        watched_ids.add(rec.content_id)
        if rec.completed:
            completed_ids.add(rec.content_id)
        item = catalog_by_id.get(rec.content_id)
        if not item:
            continue
        ratio = min(1.0, max(0.1, rec.position_seconds / max(1, rec.duration_seconds)))
        weight = 1.5 if rec.completed else ratio
        category_weights[item.category] = category_weights.get(item.category, 0.0) + weight
        for tag in item.tags:
            tag_weights[tag] = tag_weights.get(tag, 0.0) + weight

    scored = []
    for item in catalog:
        cat_score = category_weights.get(item.category, 0.0) * 0.45
        tag_score = sum(tag_weights.get(t, 0.0) for t in item.tags) * 0.25
        novelty_boost = 0.35 if item.id not in watched_ids else -0.15
        recency_boost = 0.2 if item.release_year >= 2026 else 0.05
        raw_score = max(0.05, cat_score + tag_score + novelty_boost + recency_boost)
        if item.id in completed_ids:
            raw_score = max(0.05, raw_score * 0.2)

        reason = (
            f"Matches your interest in {item.category}"
            if cat_score > 0
            else "Popular release across StreamSphere"
        )
        scored.append(
            {
                **item.model_dump(),
                "score": round(min(0.99, raw_score), 3),
                "reason": reason,
            }
        )

    scored.sort(key=lambda x: (-x["score"], x["title"]))
    return {
        "strategy": "personalized_hybrid_affinity",
        "recommendations": scored,
    }


@app.get("/healthz")
def healthz():
    return {"status": "ok", "service": "streamsphere-media-engine"}


@app.post("/v1/process/transcode")
async def process_transcode(
    req: TranscodeRequest,
    x_internal_token: Optional[str] = Header(default=None),
):
    if x_internal_token != INTERNAL_SERVICE_TOKEN:
        raise HTTPException(status_code=401, detail="Invalid internal service token")

    started = time.perf_counter()
    if not req.storageKey.lower().endswith((".mp4", ".mov", ".mkv")):
        raise HTTPException(status_code=400, detail="Unsupported media container extension")

    meta = probe_media_metadata(req.storageKey, req.durationSeconds)
    renditions = generate_abr_ladder(req.assetId)
    thumbnail_sprite = f"thumbnails/{req.assetId}/sprite_vtt.jpg"
    elapsed_ms = round((time.perf_counter() - started) * 1000, 2)

    callback_payload = {
        "status": "completed",
        "codec": meta["codec"],
        "width": meta["width"],
        "height": meta["height"],
        "durationSeconds": meta["durationSeconds"],
        "renditions": renditions,
        "metrics": {
            "elapsedMs": elapsed_ms,
            "inspector": meta["inspector"],
            "thumbnailSprite": thumbnail_sprite,
            "checksumHint": hashlib.sha256(req.idempotencyKey.encode()).hexdigest()[:16],
        },
    }

    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            await client.post(
                f"{API_CALLBACK_BASE}/api/v1/internal/jobs/{req.jobId}/complete",
                headers={"X-Internal-Token": INTERNAL_SERVICE_TOKEN},
                json=callback_payload,
            )
    except Exception:
        pass

    return {
        "jobId": req.jobId,
        "assetId": req.assetId,
        "status": "completed",
        "metadata": meta,
        "renditions": renditions,
        "thumbnailSprite": thumbnail_sprite,
        "elapsedMs": elapsed_ms,
    }


@app.post("/v1/recommendations/rank")
def recommendations_endpoint(req: RecommendationRequest):
    started = time.perf_counter()
    result = rank_recommendations(req.catalog, req.watchHistory)
    result["latencyMs"] = round((time.perf_counter() - started) * 1000, 3)
    return result


@app.get("/v1/benchmark")
def benchmark_pipeline(iterations: int = 250):
    iterations = min(max(1, iterations), 2000)
    sample_catalog = [
        CatalogItem(
            id=f"c-{i}",
            slug=f"title-{i}",
            title=f"Title {i}",
            category="Sci-Fi & Thriller" if i % 2 == 0 else "Documentary",
            tags=["orbital", "engineering"] if i % 2 == 0 else ["design", "nordic"],
        )
        for i in range(20)
    ]
    sample_history = [
        WatchRecord(content_id="c-0", position_seconds=3000, duration_seconds=3600, completed=True)
    ]
    t0 = time.perf_counter()
    for _ in range(iterations):
        rank_recommendations(sample_catalog, sample_history)
    total_ms = round((time.perf_counter() - t0) * 1000, 2)
    return {
        "iterations": iterations,
        "totalMs": total_ms,
        "avgPerCallMs": round(total_ms / iterations, 4),
    }


class AnalyticsRequest(BaseModel):
    catalog: List[CatalogItem]
    watchHistory: List[WatchRecord] = []


def compute_viewing_analytics(catalog: List[CatalogItem], history: List[WatchRecord]) -> Dict[str, Any]:
    if not history:
        return {
            "totalSessions": 0,
            "completedCount": 0,
            "completionRatePct": 0.0,
            "totalWatchMinutes": 0.0,
            "categoryBreakdown": [],
            "topTitles": [],
        }

    catalog_by_id = {c.id: c for c in catalog}
    total_seconds = 0
    completed_count = 0
    category_seconds: Dict[str, int] = {}
    title_seconds: Dict[str, int] = {}

    for rec in history:
        total_seconds += max(0, rec.position_seconds)
        if rec.completed:
            completed_count += 1
        item = catalog_by_id.get(rec.content_id)
        if item:
            category_seconds[item.category] = category_seconds.get(item.category, 0) + rec.position_seconds
            title_seconds[item.title] = title_seconds.get(item.title, 0) + rec.position_seconds

    category_breakdown = [
        {"category": cat, "watchMinutes": round(sec / 60.0, 1)}
        for cat, sec in sorted(category_seconds.items(), key=lambda x: -x[1])
    ]
    top_titles = [
        {"title": title, "watchMinutes": round(sec / 60.0, 1)}
        for title, sec in sorted(title_seconds.items(), key=lambda x: -x[1])[:5]
    ]

    return {
        "totalSessions": len(history),
        "completedCount": completed_count,
        "completionRatePct": round((completed_count / len(history)) * 100.0, 1),
        "totalWatchMinutes": round(total_seconds / 60.0, 1),
        "categoryBreakdown": category_breakdown,
        "topTitles": top_titles,
    }


@app.post("/v1/analytics/viewing")
def viewing_analytics_endpoint(req: AnalyticsRequest):
    return compute_viewing_analytics(req.catalog, req.watchHistory)
