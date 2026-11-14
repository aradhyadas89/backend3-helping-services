import { WebSocket } from 'ws';
import { logger } from '../config/logger';

export interface WsMessagePayload {
  event:
    | 'ORDER_OFFER'
    | 'ORDER_ASSIGNED'
    | 'ORDER_CANCELLED'
    | 'PAYMENT_CONFIRMED'
    | 'CASH_CONFIRMED'
    | 'WALLET_CREDITED'
    | 'SOS_ACKNOWLEDGED'
    | 'SYSTEM_ALERT'
    | 'NEW_ORDER_RING'
    | 'ORDER_LIVE_LOCATION'
    | 'LIVE_PONG';
  type?: string;
  data: any;
  timestamp: string;
}

export class PartnerWsDispatcher {
  private connections = new Map<string, Set<WebSocket>>();

  registerConnection(partnerId: string, ws: WebSocket): void {
    if (!this.connections.has(partnerId)) {
      this.connections.set(partnerId, new Set());
    }
    this.connections.get(partnerId)!.add(ws);
    logger.info(`[WS] Partner ${partnerId} connected (Active sockets: ${this.connections.get(partnerId)!.size})`);

    ws.on('close', () => {
      this.removeConnection(partnerId, ws);
    });

    ws.on('error', (err) => {
      logger.warn(`[WS] Error on partner ${partnerId} socket:`, err);
      this.removeConnection(partnerId, ws);
    });
  }

  removeConnection(partnerId: string, ws: WebSocket): void {
    const sockets = this.connections.get(partnerId);
    if (sockets) {
      sockets.delete(ws);
      if (sockets.size === 0) {
        this.connections.delete(partnerId);
        logger.info(`[WS] Partner ${partnerId} all sockets closed`);
      }
    }
  }

  sendToPartner(partnerId: string, event: WsMessagePayload['event'], data: any): boolean {
    const sockets = this.connections.get(partnerId);
    if (!sockets || sockets.size === 0) {
      return false;
    }

    const payload = {
      event,
      type: event,
      data,
      timestamp: new Date().toISOString(),
      ...data, // spread data keys for direct top-level access if expected
    };

    const message = JSON.stringify(payload);
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(message);
      }
    }
    return true;
  }

  broadcastToOnlinePartners(event: WsMessagePayload['event'], data: any): void {
    const payload = {
      event,
      type: event,
      data,
      timestamp: new Date().toISOString(),
      ...data, // spread data keys for direct top-level access if expected
    };
    const message = JSON.stringify(payload);

    for (const [, sockets] of this.connections) {
      for (const ws of sockets) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(message);
        }
      }
    }
  }

  getConnectedPartnerCount(): number {
    return this.connections.size;
  }

  isPartnerConnected(partnerId: string): boolean {
    return this.connections.has(partnerId);
  }
}

export const partnerWsDispatcher = new PartnerWsDispatcher();

