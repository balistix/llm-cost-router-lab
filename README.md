# LLM Cost Router Lab

This project is a local learning lab for exploring how an LLM gateway can route requests across multiple providers while balancing quality, latency, reliability, and cost. It chooses the cheapest provider that still satisfies the caller's constraints, then falls back safely when an attempted provider fails.

No external LLM APIs are called. Providers are deterministic local simulations so routing, fallback, and metrics behavior can be explored repeatably.

## Quick Start

```bash
npm install
npm test
npm start
```

The service starts on `http://localhost:3000` by default. Set `PORT` to override it.

```bash
PORT=4000 npm start
```

## Configuration

`MID_REQUEST_FAILURE_COST_RATE` controls how much of a provider's estimated cost is charged when it fails after starting work.

```bash
MID_REQUEST_FAILURE_COST_RATE=0.4 npm start
```

The default is `0.4`. The valid range is `0 <= rate <= 1`.

This value is configurable because real providers differ: some charge nothing for failed requests, some charge for prompt processing, and some may charge for partial generation. The router reads the value from central config instead of hardcoding it in the fallback logic.

## API

### POST `/route`

Routes a prompt to the cheapest eligible provider.

Request:

```json
{
  "prompt": "Summarize this customer conversation",
  "quality_floor": "medium",
  "max_latency_ms": 1000,
  "max_cost_usd": 0.01,
  "request_id": "req-123"
}
```

Success response:

```json
{
  "output": "[local-balanced] mock response for: Summarize this customer conversation",
  "provider_used": "local-balanced",
  "latency_ms": 420,
  "cost_usd": 0.001,
  "candidates_considered": ["local-balanced", "local-premium"]
}
```

Error response:

```json
{
  "error": {
    "code": "NO_ELIGIBLE_PROVIDER",
    "message": "No provider satisfies the requested constraints.",
    "request_id": "req-123",
    "details": {
      "rejected_by": {
        "quality": ["local-cheap"],
        "latency": [],
        "cost": [],
        "health": []
      }
    }
  }
}
```

### GET `/providers`

Returns the current provider registry.

```bash
curl http://localhost:3000/providers
```

Each provider exposes:

- `id`
- `quality_tier`
- `mean_latency_ms`
- `price_per_1k_input`
- `price_per_1k_output`
- `health`
- `failure_mode`

### POST `/providers/:id/health`

Sets provider health so routing behavior can be explored manually.

```bash
curl -X POST http://localhost:3000/providers/local-cheap/health \
  -H 'Content-Type: application/json' \
  -d '{"health":"down"}'
```

Valid health states are `up`, `degraded`, and `down`.

### GET `/metrics`

Returns operational metrics.

```bash
curl http://localhost:3000/metrics
```

Metrics include:

- total route requests
- successful and failed route requests
- calls by provider
- requests with fallback
- fallback rate
- total and average actual cost
- average cost saved versus baseline

## Routing Decisions

The router applies hard constraints first:

1. Exclude providers below `quality_floor`.
2. Exclude providers whose estimated latency exceeds `max_latency_ms`.
3. Exclude providers whose estimated success cost exceeds `max_cost_usd`.
4. Exclude providers marked `down`.

Survivors are sorted by estimated cost ascending. The cheapest eligible provider is attempted first.

Providers marked `degraded` remain eligible, but their simulated latency is penalized and they may fail. This models a provider that is risky but not fully unavailable.

## Fallback Budget Accounting

Fallback uses remaining budget, not the original budget.

For each request, the router tracks:

```text
remaining_cost_usd = max_cost_usd - spent_cost_usd
remaining_latency_ms = max_latency_ms - elapsed_latency_ms
```

Every fallback candidate must satisfy both:

```text
estimated_cost <= remaining_cost_usd
estimated_latency <= remaining_latency_ms
```

Accounting rules:

- Successful attempts consume full estimated provider cost and simulated latency.
- Mid-request failures consume `MID_REQUEST_FAILURE_COST_RATE * estimated_cost` and simulated latency.
- Unavailable or unresponsive providers consume latency but `0` cost.
- Providers marked `down` are skipped before attempt and consume no cost or latency.

The service does not retry the same provider within a single `/route` call. Each eligible provider gets at most one attempt, then the router falls back to the next-cheapest provider that still fits the remaining budget.

## Structured Errors

The app returns structured errors with `code`, `message`, optional `request_id`, and optional `details`.

Implemented top-level error codes:

- `INVALID_JSON`
- `MISSING_REQUIRED_FIELD`
- `INVALID_FIELD_TYPE`
- `INVALID_QUALITY_FLOOR`
- `INVALID_CONSTRAINT_VALUE`
- `PROMPT_TOO_LARGE`
- `PROVIDER_NOT_FOUND`
- `INVALID_PROVIDER_HEALTH`
- `INVALID_ROUTER_CONFIG`
- `NO_ELIGIBLE_PROVIDER`
- `NO_FALLBACK_PROVIDER_AVAILABLE`
- `NO_FALLBACK_WITHIN_REMAINING_BUDGET`
- `ALL_PROVIDER_ATTEMPTS_FAILED`
- `REQUEST_TIMEOUT_BUDGET_EXHAUSTED`
- `REQUEST_COST_BUDGET_EXHAUSTED`

Attempt-level failure codes may appear in error details:

- `PROVIDER_DOWN_SKIPPED`
- `PROVIDER_DEGRADED_ATTEMPTED`
- `PROVIDER_UNAVAILABLE`
- `PROVIDER_UNRESPONSIVE`
- `PROVIDER_SIMULATED_MID_REQUEST_FAILURE`
- `PROVIDER_COST_EXCEEDED`
- `PROVIDER_LATENCY_EXCEEDED`

## Cost-Saved Baseline

For each successful routed request, the service computes a baseline cost from the highest-quality eligible provider that satisfied the original hard constraints. It then compares that cost with the actual routed cost.

```text
cost_saved = max(baseline_cost - actual_cost, 0)
```

`average_cost_saved_usd` averages this value across successful requests with a valid baseline.

This is intentionally conservative. It does not claim the cheapest provider is always equivalent in real quality; it only measures savings against a declared-quality baseline for requests where the router met the caller's requested quality floor.

## If Quality Is Unobservable

In production, provider quality is rarely directly observable per request. I would replace static tiers with a measured quality signal built from:

- offline eval suites by task type
- regression tests for important customer workflows
- human review samples
- user feedback and correction rates
- task success metrics
- safety and policy failure rates
- confidence intervals over recent traffic

The router should avoid treating quality as a single global score. A provider can be strong at summarization and weak at code generation, so quality should be segmented by task class where possible.

## Sustained Provider Degradation

Under sustained degradation, routing should gradually reduce exposure instead of waiting for total failure:

- mark the provider `degraded` after repeated failures or latency spikes
- penalize estimated latency and failure risk
- shed traffic to healthier providers
- use circuit breakers to temporarily exclude the provider
- send periodic probe requests to detect recovery
- alert operators when degradation changes cost or fallback rate

This local learning version keeps the behavior intentionally simple: `degraded` providers remain eligible but behave worse in simulation, while `down` providers are skipped entirely.

## Validation

Run:

```bash
npm test
```

The validation suite exercises:

- quality filtering
- latency filtering
- fallback within remaining budget
- configurable failed-attempt charge behavior
- cost cap enforcement
- provider health updates
- skipping down providers
- unavailable provider fallback
- structured infeasible errors
- metrics updates
