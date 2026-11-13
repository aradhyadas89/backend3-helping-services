import dns from 'dns';
import mongoose, { Connection, ConnectOptions } from 'mongoose';
import { env } from './env';
import { logger } from './logger';

// Resolve DNS SRV issues on Windows / local ISP networks
try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch {
  // Ignore in restricted sandboxes
}

let analyticsConnection: Connection | null = null;
let coreConnection: Connection | null = null;
let catalogConnection: Connection | null = null;

const isTestEnv = process.env.NODE_ENV === 'test';

const mongooseOptions: ConnectOptions = {
  maxPoolSize: env.MONGODB_MAX_POOL_SIZE,
  minPoolSize: env.MONGODB_MIN_POOL_SIZE,
  serverSelectionTimeoutMS: 10000,
  socketTimeoutMS: 45000,
  family: 4,
  autoIndex: true,
};

export async function connectDB(): Promise<void> {
  if (isTestEnv) {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(env.MONGODB_URL, mongooseOptions);
    }
    analyticsConnection = mongoose.connection;
    coreConnection = mongoose.connection;
    catalogConnection = mongoose.connection;
    logger.info('Connected to in-memory test database');
    return;
  }

  try {
    const analyticsUri = env.MONGODB_ANALYTICS_URL || env.MONGODB_URL;
    logger.info(`Connecting to MongoDB Analytics Cluster (${analyticsUri.replace(/\/\/([^:]+):([^@]+)@/, '//$1:***@')})...`);

    analyticsConnection = mongoose.createConnection(analyticsUri, mongooseOptions);

    await new Promise<void>((resolve, reject) => {
      analyticsConnection?.once('open', () => {
        logger.info('Connected to MongoDB Analytics Database');
        resolve();
      });
      analyticsConnection?.once('error', (err) => {
        logger.error('Failed to connect to MongoDB Analytics Database:', err);
        reject(err);
      });
    });

    // Optional Core DB Connection
    if (env.MONGODB_CORE_URL) {
      try {
        coreConnection = mongoose.createConnection(env.MONGODB_CORE_URL, mongooseOptions);
        await new Promise<void>((resolve) => {
          coreConnection?.once('open', () => {
            logger.info('Connected to MongoDB Core Database');
            resolve();
          });
          coreConnection?.once('error', (err) => {
            logger.warn('Core DB connection warning (optional):', err);
            resolve();
          });
        });
      } catch (err) {
        logger.warn('Could not establish secondary connection to Core DB:', err);
      }
    }

    // Optional Catalog DB Connection
    if (env.MONGODB_CATALOG_URL) {
      try {
        catalogConnection = mongoose.createConnection(env.MONGODB_CATALOG_URL, mongooseOptions);
        await new Promise<void>((resolve) => {
          catalogConnection?.once('open', () => {
            logger.info('Connected to MongoDB Catalog Database');
            resolve();
          });
          catalogConnection?.once('error', (err) => {
            logger.warn('Catalog DB connection warning (optional):', err);
            resolve();
          });
        });
      } catch (err) {
        logger.warn('Could not establish secondary connection to Catalog DB:', err);
      }
    }
  } catch (error) {
    logger.error('Database connection error:', error);
    throw error;
  }
}

export function getAnalyticsDb(): Connection {
  if (analyticsConnection && analyticsConnection.readyState === 1) {
    return analyticsConnection;
  }
  return mongoose.connection;
}

export function getCoreDb(): Connection {
  if (coreConnection && coreConnection.readyState === 1) {
    return coreConnection;
  }
  return getAnalyticsDb();
}

export function getCatalogDb(): Connection {
  if (catalogConnection && catalogConnection.readyState === 1) {
    return catalogConnection;
  }
  return getAnalyticsDb();
}

export async function closeDB(): Promise<void> {
  try {
    if (analyticsConnection) {
      await analyticsConnection.close();
      analyticsConnection = null;
    }
    if (coreConnection) {
      await coreConnection.close();
      coreConnection = null;
    }
    if (catalogConnection) {
      await catalogConnection.close();
      catalogConnection = null;
    }
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    logger.info('Closed all MongoDB database connections cleanly');
  } catch (error) {
    logger.error('Error closing database connections:', error);
  }
}

