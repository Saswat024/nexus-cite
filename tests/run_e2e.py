"""Run from repository root with the test dependencies in the Python environment."""
import os
import secrets
import subprocess
import sys
import tempfile
from pathlib import Path

import socket
import time
from contextlib import ExitStack


def launch(stack, command, port, cwd="."):
    # Own the actual children. Terminating shell wrappers on Windows leaves
    # MongoDB running with its temporary files locked.
    log = stack.enter_context(tempfile.TemporaryFile())
    process = subprocess.Popen(command, env=env, cwd=cwd, stdout=log, stderr=subprocess.STDOUT)

    def stop():
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=15)
        with log:
            log.seek(0)
            if failed:
                print(log.read().decode(errors="replace")[-1500:])

    stack.callback(stop)
    for _ in range(300):
        if process.poll() is not None:
            raise RuntimeError(f"Server exited on {port}")
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                return
        except OSError:
            time.sleep(0.2)
    raise TimeoutError(port)


api = "http://127.0.0.1:18917"
env = dict(os.environ)
env.update(
    PYTHONPATH=os.pathsep.join([str(Path.cwd()), env.get("PYTHONPATH", "")]),
    NEXUS_E2E="isolated", JWT_SECRET=secrets.token_hex(32),
    MONGODB_URI="mongodb://127.0.0.1:27917", MONGODB_DB_NAME="atlas_e2e_" + secrets.token_hex(6),
    PYTHON_RAG_URL=api, GROQ_BASE_URL=api, GROQ_API_KEY="local",
    BGE_RERANKER_URL=api + "/rerank", BGE_RERANKER_API_KEY="", HUGGINGFACE_API_KEY="",
    QDRANT_URL=api, QDRANT_API_KEY="local", PYTHONIOENCODING="utf-8",
)
for port in [27917, 15917, 18917]:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", port))
failed = True
with tempfile.TemporaryDirectory(prefix="atlas-e2e-") as tmp, ExitStack() as stack:
    launch(stack, ["mongod", "--dbpath", tmp, "--bind_ip", "127.0.0.1", "--port", "27917",
                   "--logpath", str(Path(tmp) / "db.log")], 27917)
    launch(stack, [sys.executable, "tests/e2e_backend.py"], 18917)
    launch(stack, ["node", "node_modules/vite/bin/vite.js", "dev", "--host", "127.0.0.1",
                   "--port", "15917", "--strictPort"], 15917, "frontend")
    subprocess.run([sys.executable, "tests/e2e.py"], env=env, check=True, timeout=180)
    failed = False
