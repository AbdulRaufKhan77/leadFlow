import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { env } from '../config/env.js';

// Throw this from services/controllers for expected errors:
//   throw new AppError(404, 'NOT_FOUND', 'Lead not found');
export class AppError extends Error {
  constructor(statusCode, code, message, details) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function notFoundHandler(req, res, next) {
  next(new AppError(404, 'NOT_FOUND', `Route ${req.method} ${req.originalUrl} not found`));
}

// Every error response has the same shape:
//   { "error": { "code": "...", "message": "...", "details": [...] } }
// Express 5 forwards errors thrown in async handlers here automatically.
// The 4-argument signature is what makes Express treat this as an error handler.
export function errorHandler(err, req, res, next) {
  const { statusCode, code, message, details } = toErrorResponse(err);

  if (statusCode >= 500) {
    console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  }

  const body = { error: { code, message } };
  if (details) body.error.details = details;
  res.status(statusCode).json(body);
}

function toErrorResponse(err) {
  if (err instanceof AppError) {
    return err;
  }

  if (err instanceof ZodError) {
    return {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: err.issues.map((issue) => ({
        // Unknown-field errors carry the offending key names in issue.keys, not in the path.
        field: issue.keys ? issue.keys.join(', ') : issue.path.join('.'),
        message: issue.message,
      })),
    };
  }

  // Malformed JSON body (thrown by express.json()).
  if (err.type === 'entity.parse.failed') {
    return { statusCode: 400, code: 'INVALID_JSON', message: 'Request body is not valid JSON' };
  }

  if (err.type === 'entity.too.large') {
    return { statusCode: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' };
  }

  // e.g. GET /api/leads/not-an-object-id
  if (err instanceof mongoose.Error.CastError) {
    return { statusCode: 400, code: 'INVALID_ID', message: `Invalid value for ${err.path}` };
  }

  if (err instanceof mongoose.Error.ValidationError) {
    return {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Data validation failed',
      details: Object.values(err.errors).map((e) => ({ field: e.path, message: e.message })),
    };
  }

  // Unique index violation.
  if (err.code === 11000) {
    return {
      statusCode: 409,
      code: 'CONFLICT',
      message: 'A record with the same unique value already exists',
      details: err.keyValue,
    };
  }

  // Unknown error: hide internals in production.
  return {
    statusCode: 500,
    code: 'INTERNAL_ERROR',
    message: env.nodeEnv === 'production' ? 'Internal server error' : err.message,
  };
}
