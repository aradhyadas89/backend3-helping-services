import http from 'http';
import { app } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { connectDB, closeDB } from './config/database';
import { setupPartnerWebSocketServer } from './websocket/partner-ws.server';
import { livePingService } from './services/live-ping.service';

async function bootstrap() {
  try {
    // 1. Establish Multi-Database Cluster Connections
    await connectDB();

    // 2. Create HTTP Server
    const server = http.createServer(app);

    // 3. Attach Partner Real-Time WebSocket Server
    const wss = setupPartnerWebSocketServer(server);

    // 4. Start Listening
    server.listen(env.PORT, env.HOST, () => {
      logger.info(`=======================================================`);
      logger.info(`🚀 ${env.PROJECT_NAME} v${env.VERSION}`);
      logger.info(`📡 HTTP Server running on http://${env.HOST}:${env.PORT}`);
      logger.info(`⚡ WebSocket Server active on ws://${env.HOST}:${env.PORT}/ws/partner`);
      logger.info(`🌐 Environment: ${env.ENVIRONMENT}`);
      logger.info(`🩺 Health check: http://${env.HOST}:${env.PORT}${env.API_V1_STR}/health`);
      logger.info(`=======================================================`);

      // 5. Start Anti-Sleep Keepalive Worker for Render
      livePingService.startLivePingWorker();
    });

    // 6. Graceful Shutdown
    const gracefulShutdown = async (signal: string) => {
      logger.info(`Received ${signal}. Shutting down gracefully...`);
      livePingService.stopLivePingWorker();

      wss.close(() => {
        logger.info('Closed all active WebSocket connections');
      });

      server.close(async () => {
        logger.info('HTTP server closed');
        await closeDB();
        process.exit(0);
      });

      // Force shutdown if cleanup hangs
      setTimeout(() => {
        logger.error('Forced shutdown after 10s timeout');
        process.exit(1);
      }, 10000).unref();
    };

    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  } catch (error) {
    logger.error('Fatal initialization error during server bootstrap:', error);
    process.exit(1);
  }
}

// Start Server if invoked directly
if (process.env.NODE_ENV !== 'test') {
  bootstrap();
}

