const { roundUsd } = require('./provider');

class MetricsStore {
  constructor() {
    this.total_route_requests = 0;
    this.successful_route_requests = 0;
    this.failed_route_requests = 0;
    this.requests_with_fallback = 0;
    this.calls_by_provider = {};
    this.total_actual_cost_usd = 0;
    this.total_cost_saved_usd = 0;
    this.cost_saved_samples = 0;
  }

  recordSuccess(result, baselineCost) {
    this.total_route_requests += 1;
    this.successful_route_requests += 1;
    this.calls_by_provider[result.provider_used] = (this.calls_by_provider[result.provider_used] || 0) + 1;
    this.total_actual_cost_usd = roundUsd(this.total_actual_cost_usd + result.cost_usd);

    if (result.attempts.length > 1) {
      this.requests_with_fallback += 1;
    }

    if (typeof baselineCost === 'number') {
      const saved = Math.max(baselineCost - result.cost_usd, 0);
      this.total_cost_saved_usd = roundUsd(this.total_cost_saved_usd + saved);
      this.cost_saved_samples += 1;
    }
  }

  recordFailure(hadFallback) {
    this.total_route_requests += 1;
    this.failed_route_requests += 1;
    if (hadFallback) {
      this.requests_with_fallback += 1;
    }
  }

  snapshot() {
    return {
      total_route_requests: this.total_route_requests,
      successful_route_requests: this.successful_route_requests,
      failed_route_requests: this.failed_route_requests,
      calls_by_provider: this.calls_by_provider,
      requests_with_fallback: this.requests_with_fallback,
      fallback_rate: this.total_route_requests === 0
        ? 0
        : Number((this.requests_with_fallback / this.total_route_requests).toFixed(4)),
      total_actual_cost_usd: roundUsd(this.total_actual_cost_usd),
      average_actual_cost_usd: this.successful_route_requests === 0
        ? 0
        : roundUsd(this.total_actual_cost_usd / this.successful_route_requests),
      average_cost_saved_usd: this.cost_saved_samples === 0
        ? 0
        : roundUsd(this.total_cost_saved_usd / this.cost_saved_samples)
    };
  }
}

module.exports = {
  MetricsStore
};
