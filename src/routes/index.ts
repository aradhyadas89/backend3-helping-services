import { Router } from 'express';
import healthRouter from './health.route';
import authRouter from './auth.route';
import partnerRouter from './partner.route';
import orderRouter from './order.route';
import shiftRouter from './shift.route';
import walletRouter from './wallet.route';
import performanceRouter from './performance.route';
import issueRouter from './issue.route';
import adminRouter from './admin.route';

const apiRouter = Router();

// 1. Health & Probes
apiRouter.use('/health', healthRouter);
apiRouter.get(['/ping', '/live-ping', '/live'], (_req, res) => {
  res.json({
    success: true,
    message: 'pong',
    service: 'backend3-helping-services',
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
  });
});

// 2. Partner Authentication & Identity Lifecycle
apiRouter.use('/auth', authRouter);

// 3. Partner Duty & Live Availability
apiRouter.use('/partner', partnerRouter);
apiRouter.use('/users', partnerRouter); // Mobile & Admin client parity

// 4. Partner Order Dispatch, Acceptance & Dual-Phase Handshakes
apiRouter.use('/partner/orders', orderRouter);
apiRouter.use('/orders', orderRouter);

// 5. Shift & Duty Roster Management
apiRouter.use('/partner/shift', shiftRouter);

// 6. Virtual Wallet, Cash Hold & Ledger Settlement
apiRouter.use('/partner/wallet', walletRouter);
apiRouter.use('/wallet/partner/wallet', walletRouter);
apiRouter.use('/wallet', walletRouter);

// 7. Partner Performance, Rating & Tier Progression
apiRouter.use('/partner/performance', performanceRouter);

// 8. Issues & Emergency SOS Trigger
apiRouter.use('/partner/issues', issueRouter);
apiRouter.use('/partner', issueRouter);

// 9. Admin Operations (Partner Approvals, Payouts, Google Sync)
apiRouter.use('/admin', adminRouter);

export default apiRouter;
