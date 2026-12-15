"""In-process unit tests for SpeakCheck backend (no external test dependencies)."""

import asyncio
import io
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi import HTTPException, UploadFile
from starlette.datastructures import Headers

import app as speakcheck_app


class SpeakCheckTests(unittest.TestCase):
    def test_static_ui_files_exist_with_expected_controls(self) -> None:
        index_path = speakcheck_app.STATIC_DIR / "index.html"
        self.assertTrue(index_path.exists())
        html = index_path.read_text(encoding="utf-8")
        self.assertIn("SpeakCheck", html)
        self.assertIn("02:00", html)
        self.assertIn("themeToggleBtn", html)
        self.assertIn("newTopicBtn", html)
        self.assertIn("recordBtn", html)

    def test_analyze_requires_api_key(self) -> None:
        upload = UploadFile(
            file=io.BytesIO(b"fake-video-bytes"),
            filename="clip.webm",
            headers=Headers({"content-type": "video/webm"}),
        )
        with patch.dict(os.environ, {"GEMINI_API_KEY": "", "GOOGLE_API_KEY": ""}, clear=False):
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(
                    speakcheck_app.analyze_video(
                        video=upload,
                        topic="Describe a habit",
                        x_gemini_api_key=None,
                    )
                )
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertIn("API key", ctx.exception.detail)

    def test_analyze_strips_codecs_and_caps_five_mistakes(self) -> None:
        six_mistakes = [
            {
                "original": f"I goed there {i}",
                "corrected": f"I went there {i}",
                "category": "Verb Tense",
                "explanation": "Use past tense 'went' instead of 'goed'.",
            }
            for i in range(1, 7)
        ]
        mock_payload = json.dumps(
            {
                "speech_detected": True,
                "transcript": "I goed there yesterday.",
                "mistakes": six_mistakes,
            }
        )

        mock_client = MagicMock()
        mock_client.interactions.create.return_value = SimpleNamespace(
            output_text=mock_payload
        )

        upload = UploadFile(
            file=io.BytesIO(b"fake-webm-data"),
            filename="clip.webm",
            headers=Headers({"content-type": "video/webm;codecs=vp8,opus"}),
        )

        with patch("app.genai.Client", return_value=mock_client):
            result = asyncio.run(
                speakcheck_app.analyze_video(
                    video=upload,
                    topic="Talk about a trip",
                    x_gemini_api_key="AIzaMockKeyForUnitTest",
                )
            )

        self.assertTrue(result.speech_detected)
        self.assertEqual(result.transcript, "I goed there yesterday.")
        self.assertEqual(len(result.mistakes), 5)

        call_kwargs = mock_client.interactions.create.call_args.kwargs
        self.assertEqual(call_kwargs["model"], "gemini-4-hydrogen")
        media_part = call_kwargs["input"][0]
        self.assertEqual(media_part["type"], "video")
        self.assertEqual(media_part["mime_type"], "video/webm")


if __name__ == "__main__":
    unittest.main()
