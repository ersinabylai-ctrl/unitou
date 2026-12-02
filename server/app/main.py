"""Запуск: python -m app.main  (или uvicorn app.main:app)."""

from __future__ import annotations

import logging
import os

from .api import create_app

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(name)s %(levelname)s %(message)s")

app = create_app(start_background=os.environ.get("BACKGROUND", "1") != "0")

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", "8000")))
