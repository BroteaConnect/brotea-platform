from fastapi import FastAPI

app = FastAPI(
    title="__PROJECT_NAME__",
    description="__PROJECT_DESCRIPTION__",
    version="0.1.0",
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/")
def root() -> dict[str, str]:
    return {"project": "__PROJECT_SLUG__", "docs": "/docs"}
