const { FAILURE_MODES, MockProvider } = require('./provider');

const DEFAULT_PROVIDERS = [
  {
    id: 'local-cheap',
    quality_tier: 'low',
    mean_latency_ms: 180,
    price_per_1k_input: 0.001,
    price_per_1k_output: 0.002,
    failure_mode: FAILURE_MODES.NONE
  },
  {
    id: 'local-balanced',
    quality_tier: 'medium',
    mean_latency_ms: 420,
    price_per_1k_input: 0.004,
    price_per_1k_output: 0.008,
    failure_mode: FAILURE_MODES.NONE
  },
  {
    id: 'local-premium',
    quality_tier: 'high',
    mean_latency_ms: 780,
    price_per_1k_input: 0.012,
    price_per_1k_output: 0.024,
    failure_mode: FAILURE_MODES.NONE
  }
];

class ProviderRegistry {
  constructor(providerConfigs = DEFAULT_PROVIDERS) {
    this.providers = providerConfigs.map((provider) => new MockProvider(provider));
  }

  list() {
    return this.providers;
  }

  get(id) {
    return this.providers.find((provider) => provider.id === id);
  }

  setHealth(id, health) {
    const provider = this.get(id);
    if (!provider) {
      return undefined;
    }

    provider.health = health;
    return provider;
  }
}

function createRegistry(providerConfigs = DEFAULT_PROVIDERS) {
  return new ProviderRegistry(providerConfigs);
}

module.exports = {
  DEFAULT_PROVIDERS,
  ProviderRegistry,
  createRegistry
};
