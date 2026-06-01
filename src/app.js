const express = require('express');
const { loadConfig } = require('./config');
const { ApiError, errorBody } = require('./errors');
const { MetricsStore } = require('./metrics');
const { createRegistry } = require('./registry');
const { computeBestProviderBaseline, routeRequest, validateHealth } = require('./router');

function createApp(options = {}) {
  const config = loadConfig(process.env, options.config);
  const registry = options.registry || createRegistry(options.providers);
  const metrics = options.metrics || new MetricsStore();
  const app = express();

  app.use(express.json());

  app.get('/providers', (req, res) => {
    res.json({
      providers: registry.list().map((provider) => provider.toJSON())
    });
  });

  app.post('/providers/:id/health', (req, res, next) => {
    try {
      validateHealth(req.body.health);
      const provider = registry.setHealth(req.params.id, req.body.health);
      if (!provider) {
        throw new ApiError('PROVIDER_NOT_FOUND', 'Provider not found.', 404, {
          provider_id: req.params.id
        });
      }

      res.json({ provider: provider.toJSON() });
    } catch (error) {
      next(error);
    }
  });

  app.post('/route', (req, res, next) => {
    try {
      const baselineCost = computeBestProviderBaseline(registry.list(), req.body);
      const result = routeRequest({
        request: req.body,
        providers: registry.list(),
        config
      });

      metrics.recordSuccess(result, baselineCost);
      const { attempts, ...publicResult } = result;
      res.json(publicResult);
    } catch (error) {
      metrics.recordFailure(Boolean(error.attempts && error.attempts.length > 1));
      next(error);
    }
  });

  app.get('/metrics', (req, res) => {
    res.json(metrics.snapshot());
  });

  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      res.status(400).json(errorBody(new ApiError('INVALID_JSON', 'Request body must be valid JSON.', 400)));
      return;
    }

    if (err.code === 'INVALID_ROUTER_CONFIG') {
      res.status(500).json(errorBody(new ApiError(err.code, err.message, 500, err.details)));
      return;
    }

    if (err instanceof ApiError) {
      res.status(err.status).json(errorBody(err));
      return;
    }

    res.status(500).json(errorBody(new ApiError('INTERNAL_ERROR', 'An internal error occurred.', 500)));
  });

  app.locals.registry = registry;
  app.locals.metrics = metrics;
  app.locals.config = config;

  return app;
}

module.exports = {
  createApp
};
