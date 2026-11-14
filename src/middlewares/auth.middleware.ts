import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { env } from '../config/env';
import { lockManager } from '../config/redis';
import { getPartnerModel } from '../models/Partner';
import { UnauthorizedException, ForbiddenException } from './errorHandler';
import { PartnerAuthUser } from '../types';

function safeCompare(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function requirePartnerAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Authentication required. Missing Bearer token.');
    }

    const token = authHeader.split(' ')[1];

    // Check if token is blacklisted in Redis / In-Memory
    const isBlacklisted = await lockManager.isTokenBlacklisted(token);
    if (isBlacklisted) {
      throw new UnauthorizedException('Session invalidated. Please log in again.');
    }

    const decoded = jwt.verify(token, env.JWT_SECRET) as any;

    if (!decoded.partnerId) {
      throw new UnauthorizedException('Invalid partner token payload.');
    }

    const Partner = getPartnerModel();
    const partner = await Partner.findOne({ partnerId: decoded.partnerId }).lean();

    if (!partner) {
      throw new UnauthorizedException('Partner account not found.');
    }

    if (partner.isBlocked) {
      throw new ForbiddenException('Partner account has been suspended or blocked by operations.');
    }

    const authUser: PartnerAuthUser = {
      partnerId: partner.partnerId,
      email: partner.email,
      phone: partner.phone,
      name: partner.name,
      role: 'partner',
      transportMode: partner.transportMode || 'cycle',
    };

    req.user = authUser;
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Ensures partner has active GPS coordinates submitted in body or active in DB
 */
export async function requirePartnerWithGps(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const partnerId = req.user?.partnerId;
    if (!partnerId) {
      throw new UnauthorizedException('Partner authentication required.');
    }

    const bodyLat = req.body.latitude;
    const bodyLon = req.body.longitude;

    if (bodyLat !== undefined && bodyLon !== undefined) {
      return next();
    }

    const Partner = getPartnerModel();
    const partner = await Partner.findOne({ partnerId }, { latitude: 1, longitude: 1, lastLocationUpdate: 1 });

    if (!partner || partner.latitude === undefined || partner.longitude === undefined) {
      throw new ForbiddenException('Active GPS coordinates required for this operation. Please turn on device location.');
    }

    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Admin authorization check via JWT role or internal secret
 */
export function requireAdminAuth(req: Request, _res: Response, next: NextFunction): void {
  const secretHeader = (req.headers['x-admin-sub-backend-secret'] || req.headers['x-admin-secret']) as string | undefined;
  if (secretHeader && safeCompare(secretHeader, env.ADMIN_SUB_BACKEND_SECRET)) {
    return next();
  }

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const token = authHeader.split(' ')[1];
      const decoded: any = jwt.verify(token, env.JWT_SECRET);
      if (decoded?.role === 'admin' || decoded?.isAdmin) {
        req.user = decoded;
        return next();
      }
    } catch {
      // Fall through to forbidden
    }
  }

  if (req.user?.role === 'admin') {
    return next();
  }

  throw new ForbiddenException('Admin access required.');
}

