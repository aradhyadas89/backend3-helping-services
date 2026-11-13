import { Router, Request, Response } from 'express';
import mongoose from 'mongoose';
import { env } from '../config/env';
import { partnerWsDispatcher } from '../websocket/partner-ws.dispatcher';
import { sendSuccess } from '../utils/response.utils';

const router = Router();

router.get('/', (_req: Request, res: Response) => {
  const mongoStatus = mongoose.connection.readyState === 1 ? 'connected' : 'disconnected';

  const healthData = {
    service: 'Helping Services Partner Sub-Backend',
    version: env.VERSION,
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    database: {
      mongo: mongoStatus,
      host: mongoose.connection.host || 'local',
      name: mongoose.connection.name || 'helping_services_analytics',
    },
    websockets: {
      activePartnerConnections: partnerWsDispatcher.getConnectedPartnerCount(),
    },
    memory: process.memoryUsage(),
  };

  return sendSuccess(res, healthData, 'Partner Sub-Backend is healthy and operational');
});

export default router;

