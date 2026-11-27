import { Router, Request, Response } from 'express';
import { env } from '../config/env';
import { getDatabaseHealth } from '../config/database';
import { partnerWsDispatcher } from '../websocket/partner-ws.dispatcher';
import { sendSuccess } from '../utils/response.utils';

const router = Router();

router.get('/', (_req: Request, res: Response) => {
  const dbHealth = getDatabaseHealth();

  const healthData = {
    service: 'Helping Services Partner Sub-Backend',
    version: env.VERSION,
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    databases: {
      interconnected: dbHealth.isInterconnected,
      database1_core: dbHealth.database1_core,
      database2_partner: dbHealth.database2_partner,
    },
    websockets: {
      activePartnerConnections: partnerWsDispatcher.getConnectedPartnerCount(),
    },
    memory: process.memoryUsage(),
  };

  return sendSuccess(res, healthData, 'Partner Sub-Backend is healthy and operational with 2 interconnected databases');
});

/**
 * @route   GET /api/v1/health/ping
 * @route   GET /api/v1/health/live-ping
 * @desc    Lightweight uptime probe / ping
 */
router.get(['/ping', '/live-ping'], (_req: Request, res: Response) => {
  return sendSuccess(
    res,
    {
      pong: true,
      service: env.PROJECT_NAME,
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    },
    'pong'
  );
});

export default router;
