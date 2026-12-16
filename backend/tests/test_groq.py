import os
import unittest
from unittest.mock import patch

import httpx

from backend.groq import stream_groq_answer


class GroqStreamTests(unittest.IsolatedAsyncioTestCase):
    async def generate(self, ending):
        wire = 'data: {"choices":[{"delta":{"content":"answer"}}]}\r\n\r\n' + ending
        transport = httpx.MockTransport(lambda _: httpx.Response(200, text=wire))
        client = httpx.AsyncClient(transport=transport)
        with patch.dict(os.environ, GROQ_API_KEY="test"), patch(
            "backend.groq.httpx.AsyncClient", return_value=client
        ):
            return [part async for part in stream_groq_answer("question", "context")]

    async def test_complete_response(self):
        self.assertEqual(await self.generate("data: [DONE]"), ["answer"])

    async def test_incomplete_response(self):
        with self.assertRaisesRegex(RuntimeError, "before completion"):
            await self.generate("")

    async def test_error_before_done(self):
        with self.assertRaisesRegex(RuntimeError, "generation error"):
            await self.generate('data: {"error":"failed"}\n\ndata: [DONE]\n\n')
