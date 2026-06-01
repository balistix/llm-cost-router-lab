const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { FAILURE_MODES } = require('../src/provider');

function appWithProviders(providers, config = {}) {
  return createApp({
    providers,
    config: {
      midRequestFailureCostRate: 0.4,
      ...config
    }
  });
}

const low = {
  id: 'low',
  quality_tier: 'low',
  mean_latency_ms: 100,
  price_per_1k_input: 0.001,
  price_per_1k_output: 0.002
};

const medium = {
  id: 'medium',
  quality_tier: 'medium',
  mean_latency_ms: 200,
  price_per_1k_input: 0.004,
  price_per_1k_output: 0.008
};

const high = {
  id: 'high',
  quality_tier: 'high',
  mean_latency_ms: 300,
  price_per_1k_input: 0.012,
  price_per_1k_output: 0.024
};

test('quality filter only considers high-quality providers for high floor', async () => {
  const app = appWithProviders([low, medium, high]);

  const res = await request(app)
    .post('/route')
    .send({
      prompt: 'short prompt',
      quality_floor: 'high',
      max_latency_ms: 1000,
      max_cost_usd: 1
    })
    .expect(200);

  assert.equal(res.body.provider_used, 'high');
  assert.deepEqual(res.body.candidates_considered, ['high']);
});

test('latency filter excludes providers above max_latency_ms', async () => {
  const app = appWithProviders([
    { ...low, id: 'slow-cheap', mean_latency_ms: 800 },
    { ...medium, id: 'fast-balanced', mean_latency_ms: 200 }
  ]);

  const res = await request(app)
    .post('/route')
    .send({
      prompt: 'short prompt',
      quality_floor: 'low',
      max_latency_ms: 300,
      max_cost_usd: 1
    })
    .expect(200);

  assert.equal(res.body.provider_used, 'fast-balanced');
  assert.deepEqual(res.body.candidates_considered, ['fast-balanced']);
});

test('fallback within budget charges configured failure percentage and succeeds', async () => {
  const app = appWithProviders([
    { ...low, id: 'cheap-fails', failure_mode: FAILURE_MODES.MID_REQUEST },
    { ...medium, id: 'balanced-succeeds' }
  ]);

  const res = await request(app)
    .post('/route')
    .send({
      prompt: 'fallback prompt',
      quality_floor: 'low',
      max_latency_ms: 1000,
      max_cost_usd: 1
    })
    .expect(200);

  assert.equal(res.body.provider_used, 'balanced-succeeds');
  assert.deepEqual(res.body.candidates_considered, ['cheap-fails', 'balanced-succeeds']);
  assert.equal(res.body.latency_ms, 300);
  assert.ok(res.body.cost_usd > 0);
});

test('configurable failure charge changes remaining budget behavior', async () => {
  const providers = [
    {
      id: 'cheap-fails',
      quality_tier: 'low',
      mean_latency_ms: 100,
      price_per_1k_input: 0.01,
      price_per_1k_output: 0.1,
      failure_mode: FAILURE_MODES.MID_REQUEST
    },
    {
      id: 'fallback',
      quality_tier: 'low',
      mean_latency_ms: 100,
      price_per_1k_input: 0.01,
      price_per_1k_output: 0.1
    }
  ];

  await request(appWithProviders(providers, { midRequestFailureCostRate: 0.1 }))
    .post('/route')
    .send({
      prompt: 'x',
      quality_floor: 'low',
      max_latency_ms: 1000,
      max_cost_usd: 0.024
    })
    .expect(200);

  const res = await request(appWithProviders(providers, { midRequestFailureCostRate: 0.9 }))
    .post('/route')
    .send({
      prompt: 'x',
      quality_floor: 'low',
      max_latency_ms: 1000,
      max_cost_usd: 0.02
    })
    .expect(422);

  assert.equal(res.body.error.code, 'NO_FALLBACK_WITHIN_REMAINING_BUDGET');
});

test('cost cap enforcement rejects fallback that exceeds remaining cost', async () => {
  const app = appWithProviders([
    {
      id: 'cheap-fails',
      quality_tier: 'low',
      mean_latency_ms: 100,
      price_per_1k_input: 0.01,
      price_per_1k_output: 0.1,
      failure_mode: FAILURE_MODES.MID_REQUEST
    },
    {
      id: 'expensive-fallback',
      quality_tier: 'low',
      mean_latency_ms: 100,
      price_per_1k_input: 0.01,
      price_per_1k_output: 0.1
    }
  ]);

  const res = await request(app)
    .post('/route')
    .send({
      prompt: 'x',
      quality_floor: 'low',
      max_latency_ms: 1000,
      max_cost_usd: 0.016
    })
    .expect(422);

  assert.equal(res.body.error.code, 'NO_FALLBACK_WITHIN_REMAINING_BUDGET');
});

test('health update succeeds and invalid health fails', async () => {
  const app = appWithProviders([low]);

  const update = await request(app)
    .post('/providers/low/health')
    .send({ health: 'degraded' })
    .expect(200);

  assert.equal(update.body.provider.health, 'degraded');

  const invalid = await request(app)
    .post('/providers/low/health')
    .send({ health: 'offline' })
    .expect(400);

  assert.equal(invalid.body.error.code, 'INVALID_PROVIDER_HEALTH');
});

test('down provider is skipped and consumes no budget', async () => {
  const app = appWithProviders([
    { ...low, id: 'down-cheap', health: 'down' },
    { ...medium, id: 'healthy-balanced' }
  ]);

  const res = await request(app)
    .post('/route')
    .send({
      prompt: 'short prompt',
      quality_floor: 'low',
      max_latency_ms: 1000,
      max_cost_usd: 1
    })
    .expect(200);

  assert.equal(res.body.provider_used, 'healthy-balanced');
  assert.deepEqual(res.body.candidates_considered, ['healthy-balanced']);
});

test('unavailable provider consumes latency but zero cost and falls back', async () => {
  const app = appWithProviders([
    { ...low, id: 'unavailable', failure_mode: FAILURE_MODES.UNAVAILABLE },
    { ...medium, id: 'fallback' }
  ]);

  const res = await request(app)
    .post('/route')
    .send({
      prompt: 'short prompt',
      quality_floor: 'low',
      max_latency_ms: 1000,
      max_cost_usd: 1
    })
    .expect(200);

  assert.equal(res.body.provider_used, 'fallback');
  assert.equal(res.body.latency_ms, 300);
});

test('impossible constraints return NO_ELIGIBLE_PROVIDER with rejection details', async () => {
  const app = appWithProviders([low, medium, high]);

  const res = await request(app)
    .post('/route')
    .send({
      prompt: 'short prompt',
      quality_floor: 'high',
      max_latency_ms: 100,
      max_cost_usd: 1
    })
    .expect(422);

  assert.equal(res.body.error.code, 'NO_ELIGIBLE_PROVIDER');
  assert.ok(res.body.error.details.rejected_by.latency.includes('high'));
});

test('metrics tracks provider calls, fallback rate, and cost saved', async () => {
  const app = appWithProviders([low, medium, high]);

  await request(app)
    .post('/route')
    .send({
      prompt: 'short prompt',
      quality_floor: 'low',
      max_latency_ms: 1000,
      max_cost_usd: 1
    })
    .expect(200);

  const res = await request(app).get('/metrics').expect(200);

  assert.equal(res.body.total_route_requests, 1);
  assert.equal(res.body.successful_route_requests, 1);
  assert.equal(res.body.calls_by_provider.low, 1);
  assert.equal(res.body.fallback_rate, 0);
  assert.ok(res.body.average_cost_saved_usd > 0);
});
