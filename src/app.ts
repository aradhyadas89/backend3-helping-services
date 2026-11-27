import express, { Application, Request, Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { env } from './config/env';
import apiRouter from './routes';
import { correlationMiddleware } from './middlewares/correlation';
import { sanitizeInputs, preventParameterPollution } from './middlewares/security.middleware';
import { errorHandler, NotFoundException } from './middlewares/errorHandler';

export function createApp(): Application {
  const app: Application = express();

  // 1. Security Headers
  app.use(helmet());

  // 2. CORS configuration
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || env.CORS_ORIGINS.includes(origin) || env.CORS_ORIGINS.includes('*')) {
          callback(null, true);
        } else if (env.ENVIRONMENT === 'production') {
          callback(new Error('CORS policy: Origin not allowed'));
        } else {
          callback(null, true); // Permissive in dev/intranet sub-backends
        }
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'x-correlation-id',
        'x-admin-sub-backend-secret',
        'x-partner-portal-secret',
      ],
    })
  );

  // 3. Compression, JSON Parsers & Security Sanitizers
  app.use(compression());
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(sanitizeInputs);
  app.use(preventParameterPollution);

  // 4. Rate Limiter (Skipped in test environment)
  if (process.env.NODE_ENV !== 'test') {
    const limiter = rateLimit({
      windowMs: 60 * 1000,
      max: 600, // 600 requests per minute
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        success: false,
        error: { code: 429, message: 'Too many requests, please slow down' },
      },
    });
    app.use(limiter);

    // Dedicated strict rate limiter for Auth & Login endpoints (Anti-brute-force)
    const authLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 60, // 60 requests per 15 minutes per IP
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        success: false,
        error: { code: 429, message: 'Too many authentication attempts. Please try again later.' },
      },
    });
    app.use(`${env.API_V1_STR}/auth`, authLimiter);
  }

  // 5. Correlation & Header Telemetry
  app.use(correlationMiddleware);

  // 6. Logging
  if (process.env.NODE_ENV !== 'test') {
    app.use(morgan(':date[iso] :method :url :status :response-time ms - :res[content-length]'));
  }

  // 7. Base Root Route & Live Ping Probe
  app.get('/', (_req: Request, res: Response) => {
    res.json({
      service: env.PROJECT_NAME,
      version: env.VERSION,
      role: 'partner-sub-backend',
      status: 'operational',
      docs: `${env.API_V1_STR}/health`,
    });
  });

  app.get(['/ping', '/live-ping', '/live'], (_req: Request, res: Response) => {
    res.json({
      success: true,
      message: 'pong',
      service: env.PROJECT_NAME,
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    });
  });

  // 8. Mount API Router
  app.use(env.API_V1_STR, apiRouter);

  // 9. 404 Handler
  app.use((req: Request, _res: Response, next) => {
    next(new NotFoundException(`Route not found: ${req.method} ${req.originalUrl}`));
  });

  // 10. Centralized Error Handler
  app.use(errorHandler);

  return app;
}

export const app = createApp();

