import { Redis } from '@upstash/redis';
import RedisClient from 'ioredis';
import { env } from './env';
import { logger } from './logger';

class InMemStore {
  private store = new Map<string, { value: string; expiry?: number }>();

  get(key: string): string | null {
    const item = this.store.get(key);
    if (!item) return null;
    if (item.expiry && Date.now() > item.expiry) {
      this.store.delete(key);
      return null;
    }
    return item.value;
  }

  set(key: string, value: string, ttlSeconds?: number): void {
    const expiry = ttlSeconds ? Date.now() + ttlSeconds * 1000 : undefined;
    this.store.set(key, { value, expiry });
  }

  setnx(key: string, value: string, ttlSeconds?: number): boolean {
    if (this.get(key) !== null) {
      return false;
    }
    this.set(key, value, ttlSeconds);
    return true;
  }

  del(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

export class DistributedLockManager {
  private inMem = new InMemStore();
  private upstashClient: Redis | null = null;
  private ioRedisClient: RedisClient | null = null;
  private isRedisReady = false;

  constructor() {
    this.initClients();
  }

  private initClients(): void {
    if (process.env.NODE_ENV === 'test') {
      logger.info('Running in test environment: Using In-Memory Distributed Lock & Cache');
      return;
    }

    if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
      try {
        this.upstashClient = new Redis({
          url: env.UPSTASH_REDIS_REST_URL,
          token: env.UPSTASH_REDIS_REST_TOKEN,
        });
        this.isRedisReady = true;
        logger.info('Connected to Upstash Redis REST');
      } catch (err) {
        logger.warn('Failed to initialize Upstash REST Redis, falling back to in-memory', err);
      }
    } else if (env.REDIS_URL) {
      try {
        this.ioRedisClient = new RedisClient(env.REDIS_URL, {
          lazyConnect: true,
          maxRetriesPerRequest: 2,
        });
        this.ioRedisClient.connect().then(() => {
          this.isRedisReady = true;
          logger.info('Connected to Redis TCP');
        }).catch((err) => {
          logger.warn('Failed to connect to Redis TCP, using in-memory fallback', err.message);
        });
      } catch (err) {
        logger.warn('Failed to construct Redis TCP client, using in-memory fallback', err);
      }
    }
  }

  /**
   * Acquire an atomic distributed lock for order acceptance
   * @param lockKey - Key to lock, e.g. "lock:order:ORD-12345"
   * @param ttlSeconds - Lock time to live in seconds (default 15)
   * @returns boolean - true if lock was acquired, false if already locked
   */
  async acquireLock(lockKey: string, ttlSeconds = 15): Promise<boolean> {
    const lockValue = `${Date.now()}-${Math.random()}`;

    if (this.ioRedisClient && this.isRedisReady) {
      try {
        const res = await this.ioRedisClient.set(lockKey, lockValue, 'EX', ttlSeconds, 'NX');
        return res === 'OK';
      } catch (err) {
        logger.warn(`Redis lock acquisition error, using fallback:`, err);
      }
    }

    if (this.upstashClient && this.isRedisReady) {
      try {
        const res = await this.upstashClient.set(lockKey, lockValue, {
          nx: true,
          ex: ttlSeconds,
        });
        return res === 'OK';
      } catch (err) {
        logger.warn(`Upstash lock acquisition error, using fallback:`, err);
      }
    }

    return this.inMem.setnx(lockKey, lockValue, ttlSeconds);
  }

  /**
   * Release an acquired lock
   */
  async releaseLock(lockKey: string): Promise<void> {
    if (this.ioRedisClient && this.isRedisReady) {
      try {
        await this.ioRedisClient.del(lockKey);
        return;
      } catch (err) {
        logger.warn('Redis lock release error:', err);
      }
    }

    if (this.upstashClient && this.isRedisReady) {
      try {
        await this.upstashClient.del(lockKey);
        return;
      } catch (err) {
        logger.warn('Upstash lock release error:', err);
      }
    }

    this.inMem.del(lockKey);
  }

  /**
   * Blacklist a JWT token until its expiry
   */
  async blacklistToken(token: string, expirySeconds = 604800): Promise<void> {
    const key = `blacklist:${token}`;
    if (this.ioRedisClient && this.isRedisReady) {
      try {
        await this.ioRedisClient.set(key, 'blacklisted', 'EX', expirySeconds);
        return;
      } catch (err) {
        logger.warn('Redis token blacklist error:', err);
      }
    }

    if (this.upstashClient && this.isRedisReady) {
      try {
        await this.upstashClient.set(key, 'blacklisted', { ex: expirySeconds });
        return;
      } catch (err) {
        logger.warn('Upstash token blacklist error:', err);
      }
    }

    this.inMem.set(key, 'blacklisted', expirySeconds);
  }

  /**
   * Check if a JWT token is blacklisted
   */
  async isTokenBlacklisted(token: string): Promise<boolean> {
    const key = `blacklist:${token}`;
    if (this.ioRedisClient && this.isRedisReady) {
      try {
        const res = await this.ioRedisClient.get(key);
        return res !== null;
      } catch (err) {
        logger.warn('Redis token check error:', err);
      }
    }

    if (this.upstashClient && this.isRedisReady) {
      try {
        const res = await this.upstashClient.get(key);
        return res !== null;
      } catch (err) {
        logger.warn('Upstash token check error:', err);
      }
    }

    return this.inMem.get(key) !== null;
  }
}

export const lockManager = new DistributedLockManager();

