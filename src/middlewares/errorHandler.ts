import { Request, Response, NextFunction } from 'express';
import { logger } from '../config/logger';
import { sendError } from '../utils/response.utils';

export class AppError extends Error {
  public statusCode: number;
  public details?: any;

  constructor(message: string, statusCode = 500, details?: any) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class BadRequestException extends AppError {
  constructor(message = 'Bad Request', details?: any) {
    super(message, 400, details);
  }
}

export class UnauthorizedException extends AppError {
  constructor(message = 'Unauthorized: Authentication required', details?: any) {
    super(message, 401, details);
  }
}

export class ForbiddenException extends AppError {
  constructor(message = 'Forbidden: Access denied', details?: any) {
    super(message, 403, details);
  }
}

export class NotFoundException extends AppError {
  constructor(message = 'Resource not found', details?: any) {
    super(message, 404, details);
  }
}

export class ConflictException extends AppError {
  constructor(message = 'Conflict: Resource state conflict', details?: any) {
    super(message, 409, details);
  }
}

export function errorHandler(
  err: any,
  _req: Request,
  res: Response,
  _next: NextFunction
): Response {
  logger.error(`Unhandled Request Error: ${err.message}`, err.stack);

  if (err instanceof AppError) {
    return sendError(res, err.message, err.statusCode, err.details);
  }

  // Handle Mongoose duplicate key error (E11000)
  if (err.name === 'MongoServerError' && err.code === 11000) {
    const field = Object.keys(err.keyValue || {})[0] || 'field';
    return sendError(res, `Duplicate entry for ${field}: ${err.keyValue[field]}`, 409);
  }

  // Handle Mongoose validation errors
  if (err.name === 'ValidationError') {
    return sendError(res, err.message, 400, err.errors);
  }

  // Handle JWT errors
  if (err.name === 'JsonWebTokenError') {
    return sendError(res, 'Invalid authentication token', 401);
  }
  if (err.name === 'TokenExpiredError') {
    return sendError(res, 'Authentication token has expired', 401);
  }

  const isDev = process.env.NODE_ENV !== 'production';
  return sendError(
    res,
    isDev ? err.message : 'Internal Server Error',
    500,
    isDev ? err.stack : undefined
  );
}

