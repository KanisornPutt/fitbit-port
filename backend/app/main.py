from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api import auth as auth_router
from app.api import sync as sync_router
from app.db.session import init_db


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(title="FitBit Port API", version="0.1.0", lifespan=lifespan)

app.include_router(auth_router.router)
app.include_router(sync_router.router)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
