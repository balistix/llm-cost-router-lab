class ApiError extends Error {
  constructor(code, message, status = 400, details = undefined, requestId = undefined) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
    this.requestId = requestId;
  }
}

function errorBody(error) {
  const body = {
    error: {
      code: error.code || 'INTERNAL_ERROR',
      message: error.message || 'An internal error occurred.'
    }
  };

  if (error.requestId) {
    body.error.request_id = error.requestId;
  }

  if (error.details !== undefined) {
    body.error.details = error.details;
  }

  return body;
}

module.exports = {
  ApiError,
  errorBody
};
