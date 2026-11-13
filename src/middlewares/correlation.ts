import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { env } from '../config/env';

export function correlationMiddleware(req: Request, res: Response, next: NextFunction): void {
  const correlationId = (req.headers['x-correlation-id'] as string) || crypto.randomUUID();
  req.correlationId = correlationId;

  // Header Telemetry handshake matching Helping Services specifications
  res.setHeader('x-correlation-id', correlationId);
  res.setHeader('x-service-version', env.VERSION);
  res.setHeader('x-service-name', 'partner-sub-backend');

  next();
}

