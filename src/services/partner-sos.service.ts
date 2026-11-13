import { getPartnerIssueModel, IPartnerIssue, IssueType } from '../models/PartnerIssue';
import { getPartnerModel } from '../models/Partner';
import { mainBackendClient } from './main-backend-client.service';
import { partnerWsDispatcher } from '../websocket/partner-ws.dispatcher';
import { logger } from '../config/logger';
import { NotFoundException } from '../middlewares/errorHandler';

export class PartnerSosService {
  /**
   * Report an operational issue during delivery or transit
   */
  async reportIssue(partnerId: string, input: {
    orderId?: string;
    type: IssueType;
    severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    description: string;
    latitude?: number;
    longitude?: number;
  }): Promise<IPartnerIssue> {
    const PartnerIssue = getPartnerIssueModel();
    const issueId = `ISS-${Date.now()}`;

    const issue = await PartnerIssue.create({
      issueId,
      partnerId,
      orderId: input.orderId,
      type: input.type,
      severity: input.severity || 'MEDIUM',
      description: input.description,
      latitude: input.latitude,
      longitude: input.longitude,
      location:
        input.latitude !== undefined && input.longitude !== undefined
          ? { type: 'Point', coordinates: [input.longitude, input.latitude] }
          : undefined,
      status: 'OPEN',
    });

    logger.warn(`[ISSUE REPORTED] Partner ${partnerId} - Issue: ${issue.issueId} (${input.type})`);
    return issue;
  }

  /**
   * Critical Emergency SOS Trigger
   */
  async triggerSos(partnerId: string, input: {
    emergencyType: string;
    latitude: number;
    longitude: number;
    batteryLevel?: number;
    description?: string;
  }): Promise<IPartnerIssue> {
    const Partner = getPartnerModel();
    const PartnerIssue = getPartnerIssueModel();

    const partner = await Partner.findOne({ partnerId });
    if (!partner) {
      throw new NotFoundException(`Partner ${partnerId} not found`);
    }

    const issueId = `SOS-${Date.now()}`;
    const description =
      input.description ||
      `CRITICAL SOS TRIGGERED: ${input.emergencyType} reported by ${partner.name} (${partner.phone})`;

    const issue = await PartnerIssue.create({
      issueId,
      partnerId,
      orderId: partner.activeOrderId || undefined,
      type: 'SOS_EMERGENCY',
      severity: 'CRITICAL',
      description,
      latitude: input.latitude,
      longitude: input.longitude,
      location: {
        type: 'Point',
        coordinates: [input.longitude, input.latitude],
      },
      batteryLevel: input.batteryLevel,
      status: 'OPEN',
    });

    logger.error(`[EMERGENCY SOS] Partner ${partnerId} (${partner.phone}) at [${input.latitude}, ${input.longitude}]!`);

    // Broadcast acknowledgement to partner WebSocket
    partnerWsDispatcher.sendToPartner(partnerId, 'SOS_ACKNOWLEDGED', {
      issueId: issue.issueId,
      message: 'Emergency SOS received. Dispatch team and emergency contacts alerted.',
      emergencyContactName: partner.emergencyContactName,
      emergencyContactPhone: partner.emergencyContactPhone,
    });

    // Notify Telemetry / Admin Sub-Backend
    await mainBackendClient.notifyMainBackend('/api/v1/internal/alerts/sos', {
      issueId: issue.issueId,
      partnerId,
      partnerName: partner.name,
      partnerPhone: partner.phone,
      emergencyContactPhone: partner.emergencyContactPhone,
      latitude: input.latitude,
      longitude: input.longitude,
      batteryLevel: input.batteryLevel,
      createdAt: issue.createdAt,
    });

    return issue;
  }
}

export const partnerSosService = new PartnerSosService();

