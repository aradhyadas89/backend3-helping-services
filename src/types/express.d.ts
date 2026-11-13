import { PartnerAuthUser } from './index';

declare global {
  namespace Express {
    interface Request {
      user?: PartnerAuthUser;
      correlationId?: string;
    }
  }
}

export {};

