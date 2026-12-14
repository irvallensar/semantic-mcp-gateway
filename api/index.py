"""
FastAPI Entrypoint for the Semantic MCP & LLM Gateway.
"""
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator
from core_gateway import SemanticGateway, GatewayResponse
from api.mcp_engine.registry import ALL_MCP_TOOLS

app = FastAPI(
    title="Semantic MCP & LLM Gateway",
    description="High-Throughput Semantic Router, MCP Tool Pruner, Pre-Flight Guardrail & Multi-Provider Circuit Breaker.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Singleton gateway instance (preserves in-memory Semantic Cache across requests)
gateway = SemanticGateway()


class ExecuteRequest(BaseModel):
    prompt: str = Field(
        ...,
        min_length=1,
        max_length=8000,
        examples=[
            "Can you check why our latest GitHub Actions CI run failed on branch staging in repo irvallen/gateway?"
        ],
    )
    enable_mcp_tools: bool = Field(default=True)
    use_cache: bool = Field(default=True)
    simulate_primary_outage: bool = Field(default=False)

    @field_validator("prompt")
    @classmethod
    def validate_non_blank_prompt(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Prompt cannot be empty or whitespace-only.")
        return cleaned


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError):
    formatted_errors = []
    for err in exc.errors():
        loc = ".".join(str(part) for part in err.get("loc", []) if part != "body") or "request"
        msg = err.get("msg", "Invalid value")
        # Strip Pydantic's "Value error, " prefix for cleaner user-facing text
        if msg.startswith("Value error, "):
            msg = msg[len("Value error, "):]
        formatted_errors.append({"field": loc, "message": msg})

    summary = "; ".join(f"{e['field']}: {e['message']}" for e in formatted_errors)
    return JSONResponse(
        status_code=422,
        content={
            "error_code": "VALIDATION_ERROR",
            "message": f"Invalid request payload — {summary}",
            "details": formatted_errors,
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception):
    return JSONResponse(
        status_code=500,
        content={
            "error_code": "INTERNAL_GATEWAY_ERROR",
            "message": f"Gateway execution failed ({type(exc).__name__}): {str(exc)[:240] or 'No additional detail returned by runtime.'}",
        },
    )


@app.get("/api/health")
async def health_check():
    return {
        "status": "healthy",
        "registered_mcp_tools": len(ALL_MCP_TOOLS),
        "cached_entries": len(gateway.cache._store),
        "tiers": {
            "fast": gateway.fast_model,
            "heavy": gateway.heavy_model,
            "fallback_chain": gateway.fallback_chain,
        },
    }


@app.get("/api/tools")
async def list_mcp_tools():
    return {
        "total": len(ALL_MCP_TOOLS),
        "tools": [t.model_dump() for t in ALL_MCP_TOOLS],
    }


@app.post("/api/execute", response_model=GatewayResponse)
async def execute_prompt(req: ExecuteRequest):
    return await gateway.execute(
        prompt=req.prompt,
        enable_mcp_tools=req.enable_mcp_tools,
        use_cache=req.use_cache,
        simulate_primary_outage=req.simulate_primary_outage,
    )