import axios from 'axios';
import { env } from '../config/env';
import { logger } from '../config/logger';

export interface PingHistoryEntry {
  timestamp: string;
  latencyMs: number;
  status: 'SUCCESS' | 'FAILED';
  statusCode?: number;
  error?: string;
  url: string;
}

export interface LivePingStats {
  totalPingsSent: number;
  successfulPings: number;
  failedPings: number;
  consecutiveFailures: number;
  lastPingAt: string | null;
  lastPingLatencyMs: number | null;
  lastPingStatus: 'SUCCESS' | 'FAILED' | 'IDLE';
  lastFailureReason: string | null;
  history: PingHistoryEntry[];
}

export class LivePingService {
  private isRunning: boolean = false;
  private pingTimer: NodeJS.Timeout | null = null;
  private warmupTimer: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;

  private stats: LivePingStats = {
    totalPingsSent: 0,
    successfulPings: 0,
    failedPings: 0,
    consecutiveFailures: 0,
    lastPingAt: null,
    lastPingLatencyMs: null,
    lastPingStatus: 'IDLE',
    lastFailureReason: null,
    history: [],
  };

  public getTargetUrl(): string {
    if (env.LIVE_PING_URL && env.LIVE_PING_URL.trim().length > 0) {
      return env.LIVE_PING_URL.trim();
    }

    if (env.RENDER_EXTERNAL_URL && env.RENDER_EXTERNAL_URL.trim().length > 0) {
      const cleanUrl = env.RENDER_EXTERNAL_URL.trim().replace(/\/+$/, '');
      return `${cleanUrl}${env.API_V1_STR}/health/ping`;
    }

    const host = env.HOST === '0.0.0.0' ? '127.0.0.1' : env.HOST;
    return `http://${host}:${env.PORT}${env.API_V1_STR}/health/ping`;
  }

  public async pingSelf(): Promise<{
    success: boolean;
    url: string;
    latencyMs: number;
    statusCode?: number;
    error?: string;
  }> {
    const targetUrl = this.getTargetUrl();
    const startTime = Date.now();
    this.stats.totalPingsSent++;

    try {
      const response = await axios.get(targetUrl, {
        timeout: 12000,
        validateStatus: () => true,
        headers: {
          'User-Agent': 'HelpingServices-PartnerLivePing/1.0 (Render Keep-Alive)',
          'x-live-ping': 'true',
        },
      });

      const latencyMs = Date.now() - startTime;
      const isSuccess = response.status >= 200 && response.status < 400;

      if (isSuccess) {
        this.stats.successfulPings++;
        this.stats.consecutiveFailures = 0;
        this.stats.lastPingStatus = 'SUCCESS';
        this.stats.lastFailureReason = null;
        this.stats.lastPingAt = new Date().toISOString();
        this.stats.lastPingLatencyMs = latencyMs;

        logger.info(
          `[LIVE-PING] Partner self-ping SUCCESS -> ${targetUrl} [${response.status}] in ${latencyMs}ms (Render Keep-Alive Active)`
        );
      } else {
        this.stats.failedPings++;
        this.stats.consecutiveFailures++;
        this.stats.lastPingStatus = 'FAILED';
        this.stats.lastFailureReason = `HTTP ${response.status}: ${response.statusText || 'Unexpected status'}`;
        this.stats.lastPingAt = new Date().toISOString();
        this.stats.lastPingLatencyMs = latencyMs;

        logger.warn(
          `[LIVE-PING] Partner self-ping returned non-2xx -> ${targetUrl} [${response.status}] in ${latencyMs}ms`
        );
        this.scheduleRetry();
      }

      const entry: PingHistoryEntry = {
        timestamp: new Date().toISOString(),
        latencyMs,
        status: isSuccess ? 'SUCCESS' : 'FAILED',
        statusCode: response.status,
        url: targetUrl,
      };
      this.recordHistory(entry);

      return {
        success: isSuccess,
        url: targetUrl,
        latencyMs,
        statusCode: response.status,
      };
    } catch (err: any) {
      const latencyMs = Date.now() - startTime;
      const errorMsg = err.message || 'Unknown network error during self-ping';

      this.stats.failedPings++;
      this.stats.consecutiveFailures++;
      this.stats.lastPingStatus = 'FAILED';
      this.stats.lastFailureReason = errorMsg;
      this.stats.lastPingAt = new Date().toISOString();
      this.stats.lastPingLatencyMs = latencyMs;

      logger.warn(`[LIVE-PING] Partner self-ping FAILED -> ${targetUrl} (${errorMsg}) after ${latencyMs}ms`);
      this.scheduleRetry();

      const entry: PingHistoryEntry = {
        timestamp: new Date().toISOString(),
        latencyMs,
        status: 'FAILED',
        error: errorMsg,
        url: targetUrl,
      };
      this.recordHistory(entry);

      return {
        success: false,
        url: targetUrl,
        latencyMs,
        error: errorMsg,
      };
    }
  }

  private scheduleRetry(): void {
    if (!this.isRunning || this.stats.consecutiveFailures >= 5) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);

    this.retryTimer = setTimeout(async () => {
      logger.info(
        `[LIVE-PING] Executing fast retry after failure (attempt ${this.stats.consecutiveFailures})...`
      );
      await this.pingSelf();
    }, 30000);

    if (this.retryTimer.unref) {
      this.retryTimer.unref();
    }
  }

  private recordHistory(entry: PingHistoryEntry): void {
    this.stats.history.unshift(entry);
    if (this.stats.history.length > 30) {
      this.stats.history.pop();
    }
  }

  public startLivePingWorker(): void {
    if (!env.LIVE_PING_ENABLED || process.env.NODE_ENV === 'test') {
      logger.info('[LIVE-PING] Partner keep-alive worker is disabled (test or LIVE_PING_ENABLED=false)');
      return;
    }

    if (this.isRunning) {
      logger.info('[LIVE-PING] Partner keep-alive worker is already running');
      return;
    }

    this.isRunning = true;
    const intervalMinutes = Math.max(1, env.LIVE_PING_INTERVAL_MINUTES);
    const intervalMs = intervalMinutes * 60 * 1000;
    const targetUrl = this.getTargetUrl();

    logger.info(
      `[LIVE-PING] Initialized Partner Render Anti-Sleep Keep-Alive -> Target: ${targetUrl} (cadence: ${intervalMinutes} min)`
    );

    this.warmupTimer = setTimeout(async () => {
      logger.info('[LIVE-PING] Firing post-boot warm-up probe for Partner backend...');
      await this.pingSelf();
    }, 15000);

    if (this.warmupTimer.unref) {
      this.warmupTimer.unref();
    }

    this.pingTimer = setInterval(async () => {
      await this.pingSelf();
    }, intervalMs);

    if (this.pingTimer.unref) {
      this.pingTimer.unref();
    }
  }

  public stopLivePingWorker(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.warmupTimer) {
      clearTimeout(this.warmupTimer);
      this.warmupTimer = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.isRunning = false;
    logger.info('[LIVE-PING] Partner keep-alive worker stopped cleanly');
  }

  public getTelemetry(): {
    workerRunning: boolean;
    targetUrl: string;
    intervalMinutes: number;
    renderEnvironment: {
      isRender: boolean;
      externalUrl: string | null;
      serviceId: string | null;
      instanceId: string | null;
    };
    stats: {
      totalPingsSent: number;
      successfulPings: number;
      failedPings: number;
      consecutiveFailures: number;
      successRate: string;
      lastPingAt: string | null;
      lastPingLatencyMs: number | null;
      lastPingStatus: 'SUCCESS' | 'FAILED' | 'IDLE';
      lastFailureReason: string | null;
    };
    recentHistory: PingHistoryEntry[];
  } {
    const total = this.stats.totalPingsSent;
    const successes = this.stats.successfulPings;
    const successRate = total > 0 ? `${((successes / total) * 100).toFixed(1)}%` : '100.0%';

    return {
      workerRunning: this.isRunning,
      targetUrl: this.getTargetUrl(),
      intervalMinutes: env.LIVE_PING_INTERVAL_MINUTES,
      renderEnvironment: {
        isRender: env.IS_RENDER,
        externalUrl: env.RENDER_EXTERNAL_URL || null,
        serviceId: env.RENDER_SERVICE_ID || null,
        instanceId: env.RENDER_INSTANCE_ID || null,
      },
      stats: {
        totalPingsSent: this.stats.totalPingsSent,
        successfulPings: this.stats.successfulPings,
        failedPings: this.stats.failedPings,
        consecutiveFailures: this.stats.consecutiveFailures,
        successRate,
        lastPingAt: this.stats.lastPingAt,
        lastPingLatencyMs: this.stats.lastPingLatencyMs,
        lastPingStatus: this.stats.lastPingStatus,
        lastFailureReason: this.stats.lastFailureReason,
      },
      recentHistory: this.stats.history.slice(0, 10),
    };
  }
}

export const livePingService = new LivePingService();
