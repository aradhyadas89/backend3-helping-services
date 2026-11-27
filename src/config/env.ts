import dotenv from 'dotenv';
import path from 'path';

// Load .env file
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const DEFAULT_CORS_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:5173',
  'http://localhost:8000',
  'http://localhost:8001',
  'http://localhost:8002',
  'https://helper-fullstack-backend-selc.onrender.com',
  'https://backend2-helping-serivce.onrender.com',
  'https://backend3-helping-services.onrender.com',
];

function parseCorsOrigins(raw: string | undefined): string[] {
  if (!raw) return DEFAULT_CORS_ORIGINS;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return Array.from(new Set([...parsed, ...DEFAULT_CORS_ORIGINS]));
  } catch {
    const origins = raw.split(',').map((origin) => origin.trim()).filter(Boolean);
    return Array.from(new Set([...origins, ...DEFAULT_CORS_ORIGINS]));
  }
  return DEFAULT_CORS_ORIGINS;
}

export const env = {
  PROJECT_NAME: process.env.PROJECT_NAME || 'Helping Services Partner Sub-Backend',
  VERSION: process.env.VERSION || '1.0.0',
  API_V1_STR: process.env.API_V1_STR || '/api/v1',
  ENVIRONMENT: process.env.ENVIRONMENT || process.env.NODE_ENV || 'development',
  DEBUG: process.env.DEBUG === 'true' || process.env.NODE_ENV === 'development',

  HOST: process.env.HOST || '0.0.0.0',
  PORT: parseInt(process.env.PORT || '8002', 10),
  CORS_ORIGINS: parseCorsOrigins(process.env.BACKEND_CORS_ORIGINS),

  // Security Credentials
  JWT_SECRET: process.env.JWT_SECRET || 'helping-services-partner-jwt-super-secret-key-2026',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  OTP_EXPIRES_IN_MINUTES: parseInt(process.env.OTP_EXPIRES_IN_MINUTES || '10', 10),
  PARTNER_PORTAL_SECRET: process.env.PARTNER_PORTAL_SECRET || 'helping-services-partner-portal-secret-2026',
  ADMIN_SUB_BACKEND_SECRET: process.env.ADMIN_SUB_BACKEND_SECRET || 'helping-services-admin-sub-backend-secret-2026',

  // Interconnect Services
  MAIN_BACKEND_URL: process.env.MAIN_BACKEND_URL || 'https://helper-fullstack-backend-selc.onrender.com',
  TELEMETRY_SUB_BACKEND_URL: process.env.TELEMETRY_SUB_BACKEND_URL || 'https://backend2-helping-serivce.onrender.com',
  BACKEND2_URL: process.env.BACKEND2_URL || 'https://backend2-helping-serivce.onrender.com',
  BACKEND3_URL: process.env.BACKEND3_URL || 'https://backend3-helping-services.onrender.com',
  BACKEND4_URL: process.env.BACKEND4_URL || 'https://backend3-helping-services.onrender.com',

  // 2 Interconnected Databases Configuration
  MONGODB_URL: process.env.MONGODB_URL || 'mongodb://localhost:27017/helping_services_partner',
  MONGODB_DB_NAME: process.env.MONGODB_DB_NAME || 'helping_services_partner',

  // Database 1: Sub-Backend 3 Core DB (Users, Master Identity, Products, Catalog, Pickup Hubs - Separate from Main)
  MONGODB_CORE_URL: process.env.MONGODB_CORE_URL || process.env.MONGODB_CATALOG_URL || '',
  MONGODB_CORE_DB_NAME: process.env.MONGODB_CORE_DB_NAME || 'helping_sub3_core',

  // Database 2: Partner Fleet & Operations DB (Partners, Wallets, Orders, Shifts, Telemetry, Issues)
  MONGODB_PARTNER_URL: process.env.MONGODB_PARTNER_URL || process.env.MONGODB_ANALYTICS_URL || process.env.MONGODB_URL || '',
  MONGODB_PARTNER_DB_NAME: process.env.MONGODB_PARTNER_DB_NAME || process.env.MONGODB_ANALYTICS_DB_NAME || 'helping_services_partner',

  // Backward compatibility aliases
  MONGODB_ANALYTICS_URL: process.env.MONGODB_PARTNER_URL || process.env.MONGODB_ANALYTICS_URL || process.env.MONGODB_URL || '',
  MONGODB_ANALYTICS_DB_NAME: process.env.MONGODB_PARTNER_DB_NAME || process.env.MONGODB_ANALYTICS_DB_NAME || 'helping_services_partner',
  MONGODB_CATALOG_URL: process.env.MONGODB_CORE_URL || process.env.MONGODB_CATALOG_URL || '',
  MONGODB_CATALOG_DB_NAME: process.env.MONGODB_CORE_DB_NAME || 'helping_sub3_core',

  MONGODB_MAX_POOL_SIZE: parseInt(process.env.MONGODB_MAX_POOL_SIZE || '50', 10),
  MONGODB_MIN_POOL_SIZE: parseInt(process.env.MONGODB_MIN_POOL_SIZE || '10', 10),

  // Redis / Distributed Cache & Mutex
  REDIS_URL: process.env.REDIS_URL || '',
  UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL || '',
  UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN || '',

  // Email Configuration (SMTP / Nodemailer)
  SMTP_HOST: process.env.SMTP_HOST || 'smtp.gmail.com',
  SMTP_PORT: parseInt(process.env.SMTP_PORT || '465', 10),
  SMTP_USER: process.env.SMTP_USER || '',
  SMTP_PASS: process.env.SMTP_PASS || '',
  SMTP_FROM: process.env.SMTP_FROM || 'Helping Services Partner Team <helpingservicesteam@gmail.com>',
  SMTP_SECURE: process.env.SMTP_SECURE === 'true' || true,

  // Google Integration (Google Sheets, Drive & Maps)
  GOOGLE_SERVICE_ACCOUNT_EMAIL: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '',
  GOOGLE_PRIVATE_KEY: (process.env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
  GOOGLE_SHEET_ID: process.env.GOOGLE_SHEET_ID || '',
  GOOGLE_DRIVE_FOLDER_ID: process.env.GOOGLE_DRIVE_FOLDER_ID || '',
  GOOGLE_MAPS_API_KEY: process.env.GOOGLE_MAPS_API_KEY || '',
  MAPPLS_API_KEY: process.env.MAPPLS_API_KEY || '',
  MAPPLS_CLIENT_SECRET: process.env.MAPPLS_CLIENT_SECRET || '',

  // Partner Fleet Rules
  ORDER_ACCEPT_TIMEOUT_SECONDS: parseInt(process.env.ORDER_ACCEPT_TIMEOUT_SECONDS || '45', 10),
  OFFLINE_CASH_HOLD_MAX_INR: parseFloat(process.env.OFFLINE_CASH_HOLD_MAX_INR || '500.0'),
  MIN_WITHDRAWAL_INR: parseFloat(process.env.MIN_WITHDRAWAL_INR || '100.0'),
  ONLINE_TO_OFFLINE_RATIO_TARGET: parseInt(process.env.ONLINE_TO_OFFLINE_RATIO_TARGET || '5', 10),
  MERCY_EXTENSION_MINUTES: parseInt(process.env.MERCY_EXTENSION_MINUTES || '5', 10),
  SOS_ALERT_NOTIFICATION_EMAIL: process.env.SOS_ALERT_NOTIFICATION_EMAIL || 'helpingservicesteam@gmail.com',

  // Render & Anti-Sleep Live Keepalive
  IS_RENDER: process.env.RENDER === 'true',
  RENDER_EXTERNAL_URL: process.env.RENDER_EXTERNAL_URL || '',
  RENDER_SERVICE_ID: process.env.RENDER_SERVICE_ID || '',
  RENDER_INSTANCE_ID: process.env.RENDER_INSTANCE_ID || '',
  LIVE_PING_ENABLED: process.env.LIVE_PING_ENABLED !== 'false',
  LIVE_PING_INTERVAL_MINUTES: parseInt(process.env.LIVE_PING_INTERVAL_MINUTES || '10', 10),
  LIVE_PING_URL: process.env.LIVE_PING_URL || '',
};

