# Changelog

## 1.0.1 - 2026-06-03

- Renamed the package to `llm-cost-router-lab`.
- Reframed README language around a personal AI engineering learning lab.
- Refined repository wording with exploration and validation language.

## 1.0.0 - 2026-06-02

- Added Node.js Express project scaffold.
- Added configurable router config with `MID_REQUEST_FAILURE_COST_RATE`.
- Added deterministic local mock provider registry.
- Added constraint-based provider filtering by quality, latency, cost, and health.
- Added cost-aware fallback using remaining cost and latency budgets.
- Added structured API errors for validation, provider health, routing, fallback, and budget failures.
- Added `/route`, `/providers`, `/providers/:id/health`, and `/metrics` endpoints.
- Added metrics for provider calls, fallback rate, actual cost, and cost saved versus baseline.
- Added validation coverage for routing filters, fallback, cost caps, health updates, infeasible requests, and metrics.
- Added README documentation for setup, API usage, routing decisions, fallback accounting, quality assumptions, degradation handling, and validation.
