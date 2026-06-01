const { ApiError } = require('./errors');
const { compareProviderQualityDesc, meetsQuality, roundUsd } = require('./provider');

const VALID_QUALITY_FLOORS = new Set(['low', 'medium', 'high']);
const VALID_HEALTH = new Set(['up', 'degraded', 'down']);

function validateRouteRequest(body, config) {
  const required = ['prompt', 'quality_floor', 'max_latency_ms', 'max_cost_usd'];
  for (const field of required) {
    if (body[field] === undefined) {
      throw new ApiError(
        'MISSING_REQUIRED_FIELD',
        `Missing required field: ${field}.`,
        400,
        { field },
        body.request_id
      );
    }
  }

  if (typeof body.prompt !== 'string') {
    throw new ApiError('INVALID_FIELD_TYPE', 'Field prompt must be a string.', 400, {
      field: 'prompt',
      expected: 'string'
    }, body.request_id);
  }

  if (body.prompt.trim().length === 0) {
    throw new ApiError('INVALID_CONSTRAINT_VALUE', 'prompt must not be empty.', 400, {
      field: 'prompt',
      received: body.prompt
    }, body.request_id);
  }

  if (body.prompt.length > config.maxPromptCharacters) {
    throw new ApiError('PROMPT_TOO_LARGE', 'Prompt exceeds the maximum allowed input size.', 413, {
      max_characters: config.maxPromptCharacters
    }, body.request_id);
  }

  if (!VALID_QUALITY_FLOORS.has(body.quality_floor)) {
    throw new ApiError('INVALID_QUALITY_FLOOR', 'quality_floor must be one of: low, medium, high.', 400, {
      received: body.quality_floor
    }, body.request_id);
  }

  if (!Number.isFinite(body.max_latency_ms)) {
    throw new ApiError('INVALID_FIELD_TYPE', 'Field max_latency_ms must be a positive number.', 400, {
      field: 'max_latency_ms',
      expected: 'positive number'
    }, body.request_id);
  }

  if (!Number.isFinite(body.max_cost_usd)) {
    throw new ApiError('INVALID_FIELD_TYPE', 'Field max_cost_usd must be a positive number.', 400, {
      field: 'max_cost_usd',
      expected: 'positive number'
    }, body.request_id);
  }

  if (body.max_latency_ms <= 0) {
    throw new ApiError('INVALID_CONSTRAINT_VALUE', 'max_latency_ms must be greater than 0.', 400, {
      field: 'max_latency_ms',
      received: body.max_latency_ms
    }, body.request_id);
  }

  if (body.max_cost_usd <= 0) {
    throw new ApiError('INVALID_CONSTRAINT_VALUE', 'max_cost_usd must be greater than 0.', 400, {
      field: 'max_cost_usd',
      received: body.max_cost_usd
    }, body.request_id);
  }

  if (body.request_id !== undefined && typeof body.request_id !== 'string') {
    throw new ApiError('INVALID_FIELD_TYPE', 'Field request_id must be a string when provided.', 400, {
      field: 'request_id',
      expected: 'string'
    });
  }
}

function validateHealth(health) {
  if (!VALID_HEALTH.has(health)) {
    throw new ApiError('INVALID_PROVIDER_HEALTH', 'Provider health must be one of: up, degraded, down.', 400, {
      received: health
    });
  }
}

function findEligibleProviders(providers, request) {
  const rejectedBy = {
    quality: [],
    latency: [],
    cost: [],
    health: []
  };

  const eligible = [];
  for (const provider of providers) {
    const estimatedCost = provider.estimateCost(request.prompt);
    const estimatedLatency = provider.estimateLatency();

    if (provider.health === 'down') {
      rejectedBy.health.push(provider.id);
      continue;
    }

    if (!meetsQuality(provider, request.quality_floor)) {
      rejectedBy.quality.push(provider.id);
      continue;
    }

    if (estimatedLatency > request.max_latency_ms) {
      rejectedBy.latency.push(provider.id);
      continue;
    }

    if (estimatedCost > request.max_cost_usd) {
      rejectedBy.cost.push(provider.id);
      continue;
    }

    eligible.push({
      provider,
      estimatedCost,
      estimatedLatency
    });
  }

  eligible.sort((a, b) => a.estimatedCost - b.estimatedCost || a.estimatedLatency - b.estimatedLatency);

  return { eligible, rejectedBy };
}

function computeBestProviderBaseline(providers, request) {
  const { eligible } = findEligibleProviders(providers, request);
  if (eligible.length === 0) {
    return undefined;
  }

  const [best] = eligible
    .slice()
    .sort((a, b) => compareProviderQualityDesc(a.provider, b.provider) || b.estimatedCost - a.estimatedCost);

  return best.estimatedCost;
}

function routeRequest({ request, providers, config }) {
  validateRouteRequest(request, config);

  const { eligible, rejectedBy } = findEligibleProviders(providers, request);
  if (eligible.length === 0) {
    throw new ApiError('NO_ELIGIBLE_PROVIDER', 'No provider satisfies the requested constraints.', 422, {
      rejected_by: rejectedBy,
      quality_floor: request.quality_floor,
      max_latency_ms: request.max_latency_ms,
      max_cost_usd: request.max_cost_usd
    }, request.request_id);
  }

  const candidatesConsidered = eligible.map((candidate) => candidate.provider.id);
  const attempts = [];
  let spentCostUsd = 0;
  let elapsedLatencyMs = 0;
  let sawBudgetSkip = false;

  for (const candidate of eligible) {
    const remainingCostUsd = roundUsd(request.max_cost_usd - spentCostUsd);
    const remainingLatencyMs = request.max_latency_ms - elapsedLatencyMs;

    if (remainingCostUsd <= 0) {
      throw withAttempts(new ApiError('REQUEST_COST_BUDGET_EXHAUSTED', 'The request cost budget was exhausted before a provider succeeded.', 422, {
        max_cost_usd: request.max_cost_usd,
        spent_cost_usd: spentCostUsd
      }, request.request_id), attempts);
    }

    if (remainingLatencyMs <= 0) {
      throw withAttempts(new ApiError('REQUEST_TIMEOUT_BUDGET_EXHAUSTED', 'The request latency budget was exhausted before a provider succeeded.', 422, {
        max_latency_ms: request.max_latency_ms,
        elapsed_latency_ms: elapsedLatencyMs
      }, request.request_id), attempts);
    }

    if (candidate.estimatedCost > remainingCostUsd) {
      sawBudgetSkip = true;
      attempts.push({
        provider_id: candidate.provider.id,
        failure_code: 'PROVIDER_COST_EXCEEDED',
        estimated_cost_usd: candidate.estimatedCost,
        remaining_cost_usd: remainingCostUsd
      });
      continue;
    }

    if (candidate.estimatedLatency > remainingLatencyMs) {
      sawBudgetSkip = true;
      attempts.push({
        provider_id: candidate.provider.id,
        failure_code: 'PROVIDER_LATENCY_EXCEEDED',
        estimated_latency_ms: candidate.estimatedLatency,
        remaining_latency_ms: remainingLatencyMs
      });
      continue;
    }

    const execution = candidate.provider.execute(request.prompt, {
      remainingCostUsd,
      remainingLatencyMs,
      midRequestFailureCostRate: config.midRequestFailureCostRate
    });

    spentCostUsd = roundUsd(spentCostUsd + execution.charged_cost_usd);
    elapsedLatencyMs += execution.latency_ms;

    attempts.push({
      provider_id: candidate.provider.id,
      success: execution.ok,
      failure_code: execution.ok ? undefined : execution.code,
      charged_cost_usd: execution.charged_cost_usd,
      latency_ms: execution.latency_ms
    });

    if (execution.ok) {
      return {
        output: execution.output,
        provider_used: candidate.provider.id,
        latency_ms: elapsedLatencyMs,
        cost_usd: spentCostUsd,
        candidates_considered: candidatesConsidered,
        attempts
      };
    }
  }

  if (attempts.length === 0) {
    throw new ApiError('NO_FALLBACK_PROVIDER_AVAILABLE', 'The selected provider failed and no fallback provider is available.', 422, {
      attempted_providers: [],
      remaining_cost_usd: roundUsd(request.max_cost_usd - spentCostUsd),
      remaining_latency_ms: request.max_latency_ms - elapsedLatencyMs
    }, request.request_id);
  }

  if (sawBudgetSkip) {
    throw withAttempts(new ApiError('NO_FALLBACK_WITHIN_REMAINING_BUDGET', 'Fallback providers exist, but none fit the remaining budget.', 422, {
      attempted_providers: attempts.filter((attempt) => attempt.success === false).map((attempt) => attempt.provider_id),
      remaining_cost_usd: roundUsd(request.max_cost_usd - spentCostUsd),
      remaining_latency_ms: request.max_latency_ms - elapsedLatencyMs,
      attempts
    }, request.request_id), attempts);
  }

  throw withAttempts(new ApiError('ALL_PROVIDER_ATTEMPTS_FAILED', 'All eligible provider attempts failed.', 422, {
    attempts
  }, request.request_id), attempts);
}

function withAttempts(error, attempts) {
  error.attempts = attempts;
  if (error.details && !error.details.attempts) {
    error.details.attempts = attempts;
  }
  return error;
}

module.exports = {
  VALID_HEALTH,
  VALID_QUALITY_FLOORS,
  computeBestProviderBaseline,
  findEligibleProviders,
  routeRequest,
  validateHealth,
  validateRouteRequest
};
