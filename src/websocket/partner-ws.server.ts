import { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import url from 'url';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { partnerWsDispatcher } from './partner-ws.dispatcher';
import { lockManager } from '../config/redis';

export function setupPartnerWebSocketServer(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', async (request, socket, head) => {
    try {
      const parsedUrl = url.parse(request.url || '', true);
      const pathname = parsedUrl.pathname;

      if (pathname !== '/ws/partner') {
        return; // Let other paths pass through or be handled elsewhere
      }

      const token =
        (parsedUrl.query.token as string) ||
        (request.headers['sec-websocket-protocol'] as string);

      if (!token) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      const isBlacklisted = await lockManager.isTokenBlacklisted(token);
      if (isBlacklisted) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      let decoded: any;
      try {
        decoded = jwt.verify(token, env.JWT_SECRET);
      } catch (err) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      const partnerId = decoded.partnerId;
      if (!partnerId) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request, partnerId);
      });
    } catch (err) {
      logger.error('WebSocket upgrade error:', err);
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket, _request: any, partnerId: string) => {
    partnerWsDispatcher.registerConnection(partnerId, ws);

    // Send connection handshake welcome
    ws.send(
      JSON.stringify({
        event: 'SYSTEM_ALERT',
        data: { message: 'Connected to Helping Services Partner Real-Time Stream', partnerId },
        timestamp: new Date().toISOString(),
      })
    );

    ws.on('message', (message: string) => {
      try {
        const payload = JSON.parse(message.toString());
        if (payload.action === 'PING') {
          ws.send(JSON.stringify({ event: 'PONG', timestamp: new Date().toISOString() }));
        }
      } catch {
        // Ignore non-json heartbeats
      }
    });
  });

  logger.info('Partner WebSocket Server initialized on /ws/partner');
  return wss;
}
