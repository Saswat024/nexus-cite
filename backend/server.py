"""Uvicorn entry point, including the legacy command run from backend/."""

if __package__:
    from .api import app
else:
    # Keep local "uvicorn server:app" working with the same package imports as Docker.
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    from backend.api import app


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)
