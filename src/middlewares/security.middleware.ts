import { Request, Response, NextFunction } from 'express';
import { logger } from '../config/logger';

/**
 * Deep recursive sanitizer against NoSQL Operator Injection ($gt, $ne, $where, etc.)
 * and JavaScript Prototype Pollution (__proto__, constructor, prototype)
 */
export function sanitizeObject(obj: any): any {
  if (!obj || typeof obj !== 'object') {
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map(sanitizeObject);
  }

  const cleaned: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    // Prohibit MongoDB operator keys ($where, $gt, etc.) and prototype pollution keys
    if (key.startsWith('$') || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      logger.warn(`[SECURITY ALERT] Prohibited key "${key}" detected and stripped from request`);
      continue;
    }

    cleaned[key] = typeof value === 'object' && value !== null ? sanitizeObject(value) : value;
  }

  return cleaned;
}

/**
 * Express middleware to sanitize incoming body, query, and params
 */
export function sanitizeInputs(req: Request, _res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeObject(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    req.query = sanitizeObject(req.query);
  }
  if (req.params && typeof req.params === 'object') {
    req.params = sanitizeObject(req.params);
  }
  next();
}

/**
 * HTTP Parameter Pollution (HPP) Protection
 * If a query parameter is passed multiple times (?param=a&param=b), selects the last string to prevent array injection
 */
export function preventParameterPollution(req: Request, _res: Response, next: NextFunction): void {
  if (req.query && typeof req.query === 'object') {
    for (const [key, val] of Object.entries(req.query)) {
      if (Array.isArray(val)) {
        req.query[key] = val[val.length - 1];
      }
    }
  }
  next();
}
