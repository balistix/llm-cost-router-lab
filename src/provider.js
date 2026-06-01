const QUALITY_RANK = {
  low: 1,
  medium: 2,
  high: 3
};

const FAILURE_MODES = {
  NONE: 'none',
  MID_REQUEST: 'mid_request',
  UNAVAILABLE: 'unavailable',
  UNRESPONSIVE: 'unresponsive'
};

function estimateTokens(text) {
  return Math.max(1, Math.ceil(String(text || '').length / 4));
}

class MockProvider {
  constructor(config) {
    this.id = config.id;
    this.quality_tier = config.quality_tier;
    this.mean_latency_ms = config.mean_latency_ms;
    this.price_per_1k_input = config.price_per_1k_input;
    this.price_per_1k_output = config.price_per_1k_output;
    this.health = config.health || 'up';
    this.failure_mode = config.failure_mode || FAILURE_MODES.NONE;
    this.output_tokens = config.output_tokens || 120;
  }

  estimateCost(prompt) {
    const inputTokens = estimateTokens(prompt);
    const inputCost = (inputTokens / 1000) * this.price_per_1k_input;
    const outputCost = (this.output_tokens / 1000) * this.price_per_1k_output;
    return roundUsd(inputCost + outputCost);
  }

  estimateLatency() {
    if (this.health === 'degraded') {
      return Math.round(this.mean_latency_ms * 1.5);
    }
    return this.mean_latency_ms;
  }

  toJSON() {
    return {
      id: this.id,
      quality_tier: this.quality_tier,
      mean_latency_ms: this.mean_latency_ms,
      price_per_1k_input: this.price_per_1k_input,
      price_per_1k_output: this.price_per_1k_output,
      health: this.health,
      failure_mode: this.failure_mode
    };
  }

  execute(prompt, context) {
    const estimatedCost = this.estimateCost(prompt);
    const latencyMs = this.estimateLatency();

    if (this.health === 'down') {
      return {
        ok: false,
        code: 'PROVIDER_DOWN_SKIPPED',
        provider_id: this.id,
        message: 'Provider is marked down and was skipped.',
        charged_cost_usd: 0,
        latency_ms: 0
      };
    }

    if (this.failure_mode === FAILURE_MODES.UNAVAILABLE) {
      return {
        ok: false,
        code: 'PROVIDER_UNAVAILABLE',
        provider_id: this.id,
        message: 'Provider was unavailable during execution.',
        charged_cost_usd: 0,
        latency_ms: Math.min(latencyMs, context.remainingLatencyMs)
      };
    }

    if (this.failure_mode === FAILURE_MODES.UNRESPONSIVE) {
      return {
        ok: false,
        code: 'PROVIDER_UNRESPONSIVE',
        provider_id: this.id,
        message: 'Provider did not respond before the timeout budget.',
        charged_cost_usd: 0,
        latency_ms: Math.min(latencyMs, context.remainingLatencyMs)
      };
    }

    if (this.health === 'degraded' || this.failure_mode === FAILURE_MODES.MID_REQUEST) {
      return {
        ok: false,
        code: 'PROVIDER_SIMULATED_MID_REQUEST_FAILURE',
        provider_id: this.id,
        message: 'Provider failed during simulated request execution.',
        charged_cost_usd: roundUsd(estimatedCost * context.midRequestFailureCostRate),
        latency_ms: latencyMs
      };
    }

    return {
      ok: true,
      provider_id: this.id,
      output: `[${this.id}] mock response for: ${prompt}`,
      charged_cost_usd: estimatedCost,
      latency_ms: latencyMs
    };
  }
}

function roundUsd(value) {
  return Number(value.toFixed(8));
}

function meetsQuality(provider, floor) {
  return QUALITY_RANK[provider.quality_tier] >= QUALITY_RANK[floor];
}

function compareProviderQualityDesc(a, b) {
  return QUALITY_RANK[b.quality_tier] - QUALITY_RANK[a.quality_tier];
}

module.exports = {
  FAILURE_MODES,
  QUALITY_RANK,
  MockProvider,
  compareProviderQualityDesc,
  estimateTokens,
  meetsQuality,
  roundUsd
};
