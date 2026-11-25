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

/**
 * 2 Interconnected Databases Architecture
 * Database 1 (Core DB): Master Users, Identity, Commercial Products & Hubs
 * Database 2 (Partner DB): Partner KYC, Wallets, Active Orders, Shifts, Telemetry & Issues
 */
let coreConnection: Connection | null = null;
let partnerConnection: Connection | null = null;

const isTestEnv = process.env.NODE_ENV === 'test';

const mongooseOptions: ConnectOptions = {
  maxPoolSize: env.MONGODB_MAX_POOL_SIZE,
  minPoolSize: env.MONGODB_MIN_POOL_SIZE,
  serverSelectionTimeoutMS: 10000,
  socketTimeoutMS: 45000,
  family: 4,
  autoIndex: true,
};

function maskMongoUri(uri: string): string {
  return uri.replace(/\/\/([^:]+):([^@]+)@/, '//$1:***@');
}

export async function connectDB(): Promise<void> {
  if (partnerConnection && partnerConnection.readyState === 1) {
    return;
  }

  if (isTestEnv) {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(env.MONGODB_URL, mongooseOptions);
    }
    coreConnection = mongoose.connection;
    partnerConnection = mongoose.connection;
    logger.info('Connected to in-memory test database (interconnected dual pools simulated)');
    return;
  }

  try {
    // -------------------------------------------------------------
    // 1. Connect to Database 2: Partner Fleet & Operations Database
    // -------------------------------------------------------------
    const partnerUri = env.MONGODB_PARTNER_URL || env.MONGODB_URL;
    logger.info(`Connecting to Database 2 [Partner Operations DB] (${maskMongoUri(partnerUri)})...`);

    partnerConnection = mongoose.createConnection(partnerUri, mongooseOptions);

    await new Promise<void>((resolve, reject) => {
      partnerConnection?.once('open', () => {
        logger.info(`Connected to Database 2: Partner Operations DB [${partnerConnection?.name || env.MONGODB_PARTNER_DB_NAME}]`);
        resolve();
      });
      partnerConnection?.once('error', (err) => {
        logger.error('Failed to connect to Database 2 (Partner DB):', err);
        reject(err);
      });
    });

    // -------------------------------------------------------------
    // 2. Connect to Database 1: Core Platform Database (Interconnected)
    // -------------------------------------------------------------
    const coreUri = env.MONGODB_CORE_URL || env.MONGODB_CATALOG_URL;
    if (coreUri) {
      logger.info(`Connecting to Database 1 [Core Platform DB] (${maskMongoUri(coreUri)})...`);
      try {
        coreConnection = mongoose.createConnection(coreUri, mongooseOptions);
        await new Promise<void>((resolve) => {
          coreConnection?.once('open', () => {
            logger.info(`Connected to Database 1: Core Platform DB [${coreConnection?.name || env.MONGODB_CORE_DB_NAME}]`);
            resolve();
          });
          coreConnection?.once('error', (err) => {
            logger.warn('Core DB secondary connection warning (falling back to shared partner connection):', err);
            coreConnection = partnerConnection;
            resolve();
          });
        });
      } catch (err) {
        logger.warn('Could not establish dedicated connection to Core DB, falling back to shared partner connection pool:', err);
        coreConnection = partnerConnection;
      }
    } else {
      logger.info('MONGODB_CORE_URL not explicitly set; linking Database 1 (Core) to shared connection pool.');
      coreConnection = partnerConnection;
    }

    logger.info('Interconnected 2-Database Topology initialized successfully: [Database 1: Core] <---> [Database 2: Partner Operations]');
  } catch (error) {
    logger.error('Database initialization error:', error);
    throw error;
  }
}

/**
 * Access Database 1: Core Platform Database
 * Owns: User (Customer master profile, phone, address), Product (Catalog, Hubs)
 */
export function getCoreDb(): Connection {
  if (coreConnection && coreConnection.readyState === 1) {
    return coreConnection;
  }
  if (partnerConnection && partnerConnection.readyState === 1) {
    return partnerConnection;
  }
  return mongoose.connection;
}

/**
 * Access Database 2: Partner Fleet & Operations Database
 * Owns: Partner, PartnerWallet, Order, PartnerShift, PartnerIssue, PartnerTelemetry
 */
export function getPartnerDb(): Connection {
  if (partnerConnection && partnerConnection.readyState === 1) {
    return partnerConnection;
  }
  return mongoose.connection;
}

/**
 * Backward compatibility alias: getAnalyticsDb -> getPartnerDb
 */
export function getAnalyticsDb(): Connection {
  return getPartnerDb();
}

/**
 * Backward compatibility alias: getCatalogDb -> getCoreDb
 */
export function getCatalogDb(): Connection {
  return getCoreDb();
}

/**
 * Health and diagnostics for both interconnected databases
 */
export function getDatabaseHealth() {
  const coreState = coreConnection ? coreConnection.readyState : 0;
  const partnerState = partnerConnection ? partnerConnection.readyState : 0;

  const stateMap: Record<number, string> = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };

  return {
    isInterconnected: coreState === 1 && partnerState === 1,
    database1_core: {
      status: stateMap[coreState] || 'disconnected',
      host: coreConnection?.host || 'local',
      name: coreConnection?.name || env.MONGODB_CORE_DB_NAME,
      readyState: coreState,
    },
    database2_partner: {
      status: stateMap[partnerState] || 'disconnected',
      host: partnerConnection?.host || 'local',
      name: partnerConnection?.name || env.MONGODB_PARTNER_DB_NAME,
      readyState: partnerState,
    },
  };
}

export async function closeDB(): Promise<void> {
  try {
    if (coreConnection && coreConnection !== partnerConnection) {
      await coreConnection.close();
      coreConnection = null;
    }
    if (partnerConnection) {
      await partnerConnection.close();
      partnerConnection = null;
    }
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    logger.info('Closed all interconnected MongoDB database connections cleanly');
  } catch (error) {
    logger.error('Error closing database connections:', error);
  }
}
