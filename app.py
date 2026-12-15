"""SpeakCheck backend: 2-minute video recorder transcription & top-5 grammar analysis."""

from __future__ import annotations

import asyncio
import base64
import io
import os
import time
from pathlib import Path

import uvicorn
from dotenv import load_dotenv, set_key
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.staticfiles import StaticFiles
from google import genai
from pydantic import BaseModel

BASE_DIR = Path(__file__).resolve().parent
ENV_PATH = BASE_DIR / ".env"
STATIC_DIR = BASE_DIR / "static"

load_dotenv(ENV_PATH)

MAX_INLINE_BYTES = 14 * 1024 * 1024
MAX_UPLOAD_BYTES = 60 * 1024 * 1024

ANALYSIS_JSON_SCHEMA = {
    "type": "object",
    "properties": {
        "speech_detected": {
            "type": "boolean",
            "description": (
                "True if intelligible spoken words are heard in the video, "
                "False if silent or unintelligible."
            ),
        },
        "transcript": {
            "type": "string",
            "description": (
                "Complete verbatim word-for-word transcript of what the speaker said, "
                "preserving original grammar errors without auto-correcting them."
            ),
        },
        "mistakes": {
            "type": "array",
            "description": (
                "Up to the 5 biggest spoken grammar mistakes ranked from most impactful (#1) "
                "to least (#5)."
            ),
            "items": {
                "type": "object",
                "properties": {
                    "original": {
                        "type": "string",
                        "description": "Exact phrase or sentence spoken containing the grammar mistake.",
                    },
                    "corrected": {
                        "type": "string",
                        "description": "Grammatically corrected version of that phrase or sentence.",
                    },
                    "category": {
                        "type": "string",
                        "description": (
                            "Short grammar rule label (e.g., Verb Tense, Subject-Verb Agreement, "
                            "Article, Preposition, Pronoun, Word Form, Sentence Structure)."
                        ),
                    },
                    "explanation": {
                        "type": "string",
                        "description": "Concise one-sentence explanation of why it is wrong and how to fix it.",
                    },
                },
                "required": ["original", "corrected", "category", "explanation"],
            },
        },
    },
    "required": ["speech_detected", "transcript", "mistakes"],
}

SYSTEM_INSTRUCTION = """You are an expert spoken English grammar coach.
Your job is to transcribe a short video recording and identify the speaker's biggest spoken grammar mistakes.

Follow these rules strictly:
1. Transcribe every spoken word verbatim into `transcript`. Crucial: do NOT auto-correct the speaker's grammar errors in `transcript` — preserve the exact words they spoke.
2. If no intelligible speech is heard in the video, set `speech_detected` to false, `transcript` to "", and `mistakes` to [].
3. Identify up to the 5 biggest spoken English grammar mistakes, ranked from most impactful (#1) to least (#5).
4. Focus strictly on real spoken grammar mistakes (verb tense, subject-verb agreement, articles, prepositions, pronouns, pluralization, word forms, clause/sentence structure). Never flag punctuation, capitalization, or harmless filler sounds ("um", "uh").
5. Never invent mistakes: if fewer than 5 genuine grammar mistakes were made, return only the real ones."""


class SaveKeyRequest(BaseModel):
    api_key: str


class GrammarMistake(BaseModel):
    original: str
    corrected: str
    category: str
    explanation: str


class SpeechAnalysis(BaseModel):
    speech_detected: bool
    transcript: str
    mistakes: list[GrammarMistake]


def resolve_api_key(header_key: str | None) -> str:
    """Resolve the Gemini API key from request header or environment."""
    if header_key and header_key.strip():
        return header_key.strip()
    return (
        os.getenv("GEMINI_API_KEY", "").strip()
        or os.getenv("GOOGLE_API_KEY", "").strip()
    )


def _normalize_mime_type(mime_type: str | None) -> str:
    clean_mime = (mime_type or "video/webm").split(";")[0].strip().lower()
    if not (clean_mime.startswith("video/") or clean_mime.startswith("audio/")):
        return "video/webm"
    return clean_mime


def _upload_large_media(
    client: genai.Client, video_bytes: bytes, clean_mime: str
):
    """Upload media via the Gemini Files API and wait until ACTIVE."""
    uploaded = client.files.upload(
        file=io.BytesIO(video_bytes),
        config={"mime_type": clean_mime},
    )
    deadline = time.monotonic() + 60.0
    while True:
        state_name = getattr(getattr(uploaded, "state", None), "name", None)
        if state_name == "ACTIVE":
            return uploaded
        if state_name == "FAILED":
            raise RuntimeError("Gemini Files API failed to process the uploaded video.")
        if time.monotonic() >= deadline:
            raise RuntimeError("Timed out waiting for Gemini Files API to process video.")
        time.sleep(2.0)
        uploaded = client.files.get(name=uploaded.name)


def run_gemini_analysis(
    video_bytes: bytes, mime_type: str, topic: str, api_key: str
) -> SpeechAnalysis:
    """Transcribe a recorded video and extract up to 5 biggest grammar mistakes."""
    clean_mime = _normalize_mime_type(mime_type)
    media_kind = "audio" if clean_mime.startswith("audio/") else "video"
    client = genai.Client(api_key=api_key)

    uploaded_file = None
    try:
        if len(video_bytes) <= MAX_INLINE_BYTES:
            media_part = {
                "type": media_kind,
                "data": base64.b64encode(video_bytes).decode("utf-8"),
                "mime_type": clean_mime,
            }
        else:
            uploaded_file = _upload_large_media(client, video_bytes, clean_mime)
            media_part = {
                "type": media_kind,
                "uri": uploaded_file.uri,
                "mime_type": getattr(uploaded_file, "mime_type", None) or clean_mime,
            }

        topic_note = (
            f'The assigned speaking topic was: "{topic.strip()}".\n'
            if topic and topic.strip()
            else ""
        )
        interaction = client.interactions.create(
            model="gemini-4-hydrogen",
            system_instruction=SYSTEM_INSTRUCTION,
            input=[
                media_part,
                {
                    "type": "text",
                    "text": (
                        f"{topic_note}"
                        "Transcribe the speech in this video verbatim and extract "
                        "the 5 biggest spoken grammar mistakes."
                    ),
                },
            ],
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": ANALYSIS_JSON_SCHEMA,
            },
            store=False,
        )

        output_text = interaction.output_text
        if not output_text:
            raise RuntimeError("Gemini returned an empty response.")
        parsed = SpeechAnalysis.model_validate_json(output_text)
        parsed.mistakes = parsed.mistakes[:5]
        return parsed
    finally:
        if uploaded_file is not None and getattr(uploaded_file, "name", None):
            try:
                client.files.delete(name=uploaded_file.name)
            except Exception:
                pass


app = FastAPI(title="SpeakCheck")


@app.get("/api/status")
def get_status() -> dict[str, bool]:
    return {"has_api_key": bool(resolve_api_key(None))}


@app.post("/api/save-key")
def save_api_key(req: SaveKeyRequest) -> dict[str, bool]:
    cleaned_key = req.api_key.strip()
    if not cleaned_key:
        raise HTTPException(status_code=400, detail="API key cannot be empty.")
    if not ENV_PATH.exists():
        ENV_PATH.write_text("", encoding="utf-8")
    set_key(str(ENV_PATH), "GEMINI_API_KEY", cleaned_key)
    os.environ["GEMINI_API_KEY"] = cleaned_key
    return {"saved": True, "has_api_key": True}


@app.post("/api/analyze", response_model=SpeechAnalysis)
async def analyze_video(
    video: UploadFile = File(...),
    topic: str = Form(default=""),
    x_gemini_api_key: str | None = Header(default=None),
) -> SpeechAnalysis:
    api_key = resolve_api_key(x_gemini_api_key)
    if not api_key:
        raise HTTPException(
            status_code=400,
            detail="Gemini API key required. Click 'API Key' in the top right to paste your key.",
        )

    video_bytes = await video.read()
    if not video_bytes:
        raise HTTPException(status_code=400, detail="Empty recording received.")
    if len(video_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Recording too large (max 60 MB).")

    try:
        return await asyncio.to_thread(
            run_gemini_analysis,
            video_bytes,
            video.content_type or "video/webm",
            topic,
            api_key,
        )
    except HTTPException:
        raise
    except Exception as exc:
        msg = str(exc)
        lowered = msg.lower()
        if "401" in lowered or "403" in lowered or "api key not valid" in lowered or "unauthenticated" in lowered:
            raise HTTPException(
                status_code=401,
                detail="Invalid Gemini API key. Please check your key and try again.",
            ) from exc
        if "429" in lowered or "quota" in lowered or "rate limit" in lowered:
            raise HTTPException(
                status_code=429,
                detail="Gemini API rate limit or quota reached. Please try again shortly.",
            ) from exc
        raise HTTPException(
            status_code=502,
            detail=f"Analysis failed: {msg}",
        ) from exc


STATIC_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/", StaticFiles(directory=str(STATIC_DIR), html=True), name="static")


if __name__ == "__main__":
    uvicorn.run(
        app,
        host=os.getenv("HOST", "127.0.0.1"),
        port=int(os.getenv("PORT", "8080")),
    )
