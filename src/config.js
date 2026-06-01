const DEFAULT_MID_REQUEST_FAILURE_COST_RATE = 0.4;
const DEFAULT_MAX_PROMPT_CHARACTERS = 20000;

function parseRate(value, fallback = DEFAULT_MID_REQUEST_FAILURE_COST_RATE) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    const error = new Error('MID_REQUEST_FAILURE_COST_RATE must be a number between 0 and 1.');
    error.code = 'INVALID_ROUTER_CONFIG';
    error.details = {
      field: 'MID_REQUEST_FAILURE_COST_RATE',
      received: value,
      valid_range: '0 <= rate <= 1'
    };
    throw error;
  }

  return parsed;
}

function loadConfig(env = process.env, overrides = {}) {
  const envRate = parseRate(env.MID_REQUEST_FAILURE_COST_RATE);
  const overrideRate = overrides.midRequestFailureCostRate;
  const midRequestFailureCostRate = overrideRate === undefined
    ? envRate
    : parseRate(overrideRate, envRate);

  return {
    midRequestFailureCostRate,
    maxPromptCharacters: overrides.maxPromptCharacters || DEFAULT_MAX_PROMPT_CHARACTERS
  };
}

module.exports = {
  DEFAULT_MID_REQUEST_FAILURE_COST_RATE,
  DEFAULT_MAX_PROMPT_CHARACTERS,
  loadConfig
};
