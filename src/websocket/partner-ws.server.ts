import { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import url from 'url';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { partnerWsDispatcher } from './partner-ws.dispatcher';
import { lockManager } from '../config/redis';
import { getPartnerModel } from '../models/Partner';
import { mainBackendClient } from '../services/main-backend-client.service';

export function setupPartnerWebSocketServer(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', async (request, socket, head) => {
    try {
      const parsedUrl = url.parse(request.url || '', true);
      const pathname = parsedUrl.pathname || '';

      const isPartnerWs =
        pathname === '/ws/partner' ||
        pathname.startsWith('/ws/partner/') ||
        pathname === '/api/v1/ws/partner' ||
        pathname.startsWith('/api/v1/ws/partner/') ||
        pathname.startsWith('/api/v1/ws/orders/');

      if (!isPartnerWs) {
        return; // Let other paths pass through or be handled elsewhere
      }

      // Extract partnerId from URL path if present (e.g. /ws/partner/P10001 or /api/v1/ws/partner/PRT-123)
      let partnerIdFromPath: string | undefined;
      const pathParts = pathname.split('/').filter(Boolean);
      const partnerIdx = pathParts.indexOf('partner');
      if (partnerIdx !== -1 && pathParts[partnerIdx + 1]) {
        partnerIdFromPath = pathParts[partnerIdx + 1];
      }

      const token =
        (parsedUrl.query.token as string) ||
        (request.headers['sec-websocket-protocol'] as string);

      let partnerId: string | undefined;

      if (token) {
        const isBlacklisted = await lockManager.isTokenBlacklisted(token);
        if (isBlacklisted) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }

        try {
          const decoded: any = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
          partnerId = decoded.partnerId;
        } catch {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }

        // If path specifies a partnerId, verify it matches authenticated token (anti-IDOR)
        if (partnerIdFromPath && partnerId !== partnerIdFromPath) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }
      } else if (process.env.NODE_ENV === 'test' && partnerIdFromPath) {
        // Test suite harness fallback only
        partnerId = partnerIdFromPath;
      }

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

    // Keepalive Ping/Pong timer (every 30 seconds)
    const pingInterval = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }, 30000);

    ws.on('close', () => {
      clearInterval(pingInterval);
    });

    // Send connection handshake welcome
    ws.send(
      JSON.stringify({
        event: 'SYSTEM_ALERT',
        type: 'SYSTEM_ALERT',
        data: { message: 'Connected to Helping Services Partner Real-Time Stream', partnerId },
        timestamp: new Date().toISOString(),
      })
    );

    ws.on('message', async (message: string) => {
      try {
        if (typeof message === 'string' && message.length > 64 * 1024) {
          logger.warn(`[WS SECURITY] Oversized payload rejected from partner ${partnerId} (${message.length} bytes)`);
          return;
        }

        const payload = JSON.parse(message.toString());
        const actionType = (payload.type || payload.action || payload.event || '').toUpperCase();

        if (actionType === 'PING' || actionType === 'LIVE_PING' || actionType === 'HEARTBEAT') {
          const lat = payload.latitude ?? payload.location?.latitude;
          const lng = payload.longitude ?? payload.location?.longitude;
          const battery = payload.batteryLevel ?? payload.batteryPercentage ?? payload.battery_level;
          const charging = payload.isCharging ?? payload.is_charging;
          const speed = payload.speedMps ?? payload.speed;

          if (lat !== undefined && lng !== undefined) {
            const Partner = getPartnerModel();
            await Partner.updateOne(
              { partnerId },
              {
                $set: {
                  latitude: lat,
                  longitude: lng,
                  currentLocation: {
                    type: 'Point',
                    coordinates: [lng, lat],
                  },
                  lastLocationUpdate: new Date(),
                  ...(battery !== undefined && { batteryLevel: battery, lastBatteryPercentage: battery }),
                  ...(charging !== undefined && { isCharging: charging, lastBatteryCharging: charging }),
                },
              }
            );

            // Stream to Telemetry Sub-Backend (Port 8001)
            mainBackendClient.streamLocationPing({
              partnerId,
              latitude: lat,
              longitude: lng,
              role: 'partner',
              speedMps: speed,
              batteryLevel: battery,
              isCharging: charging,
            });
          }

          ws.send(
            JSON.stringify({
              event: actionType === 'LIVE_PING' ? 'LIVE_PONG' : 'PONG',
              type: actionType === 'LIVE_PING' ? 'LIVE_PONG' : 'PONG',
              partnerId,
              status: 'acknowledged',
              timestamp: new Date().toISOString(),
              serverTime: new Date().toISOString(),
            })
          );
          return;
        }

        if (actionType === 'LOCATION_UPDATE' && payload.latitude !== undefined && payload.longitude !== undefined) {
          const Partner = getPartnerModel();
          await Partner.updateOne(
            { partnerId },
            {
              $set: {
                latitude: payload.latitude,
                longitude: payload.longitude,
                currentLocation: {
                  type: 'Point',
                  coordinates: [payload.longitude, payload.latitude],
                },
                lastLocationUpdate: new Date(),
              },
            }
          );

          // Stream to Telemetry Sub-Backend (Port 8001)
          mainBackendClient.streamLocationPing({
            partnerId,
            latitude: payload.latitude,
            longitude: payload.longitude,
            role: 'partner',
            speedMps: payload.speedMps,
            batteryLevel: payload.batteryLevel,
            isCharging: payload.isCharging,
          });

          ws.send(
            JSON.stringify({
              event: 'ORDER_LIVE_LOCATION',
              type: 'ORDER_LIVE_LOCATION',
              sender_role: 'partner',
              sender_id: partnerId,
              location: {
                latitude: payload.latitude,
                longitude: payload.longitude,
                address: payload.address || 'Live Location',
                is_gps_enabled: true,
                updated_at: new Date().toISOString(),
              },
            })
          );
        }
      } catch {
        // Ignore non-json heartbeats
      }
    });
  });

  logger.info('Partner WebSocket Server initialized on /ws/partner & /api/v1/ws/partner');
  return wss;
}
