# Helping Services Partner Sub-Backend: Production Deployment Guide for Render

This guide provides step-by-step instructions for deploying the **Helping Services Partner Sub-Backend** (`backend3-helping-services`) to [Render](https://render.com).

---

## 📋 Table of Contents

1. [Architecture & Platform Requirements](#1-architecture--platform-requirements)
2. [Prerequisites Checklist](#2-prerequisites-checklist)
3. [Crucial Pre-Deployment Setup: MongoDB Atlas IP Whitelist](#3-crucial-pre-deployment-setup-mongodb-atlas-ip-whitelist)
4. [Deployment Option A: Render Blueprint (Recommended - 1 Click)](#4-deployment-option-a-render-blueprint-recommended)
5. [Deployment Option B: Manual Web Service Setup](#5-deployment-option-b-manual-web-service-setup)
6. [Environment Variables Reference](#6-environment-variables-reference)
7. [WebSocket Configuration on Render](#7-websocket-configuration-on-render)
8. [Post-Deployment Verification & Testing](#8-post-deployment-verification--testing)
9. [Troubleshooting Common Issues](#9-troubleshooting-common-issues)

---

## 1. Architecture & Platform Requirements

- **Runtime**: Node.js **>= 22.0.0** (automatically detected via [.node-version](file:///.node-version))
- **Framework**: Express.js + Native `ws` WebSocket Server
- **Port & Host**: Binds to `0.0.0.0` and listens to Render's dynamic `$PORT` (defaults to `10000`)
- **Health Check Path**: `/ping` (responds with `200 OK`, JSON status `healthy`)
- **WebSockets**: Shares the same HTTP port at `/ws/partner` over standard HTTPS/WSS

---

## 2. Prerequisites Checklist

Before deploying, ensure you have:

- [x] A **Render** account ([render.com](https://render.com)).
- [x] Your code pushed to a Git provider (**GitHub** or **GitLab**).
- [x] **MongoDB Atlas** cluster credentials (dual database connections).
- [x] **Upstash Redis** REST URL and Token.
- [x] **Gmail App Password** for SMTP authentication (`helpingservicesteam@gmail.com`).
- [x] **Google Service Account** JSON credentials for Drive & Sheets.
- [x] **Google Maps** / **Mappls** API keys.

---

## 3. Crucial Pre-Deployment Setup: MongoDB Atlas IP Whitelist

> [!IMPORTANT]
> Render Web Services use dynamic outbound IP addresses. If your MongoDB Atlas Network Access is restricted to your local IP, your Render deployment will fail to connect on startup.

1. Go to [MongoDB Atlas](https://cloud.mongodb.com/).
2. Select your project and navigate to **Security** → **Network Access**.
3. Click **Add IP Address**.
4. Select **Allow Access From Anywhere** (`0.0.0.0/0`).
5. Set Comment to: `Render Web Service Deployment`.
6. Click **Confirm**.
   _(Repeat this step for both Core and Partner Operations clusters if they are in separate Atlas projects)._

---

## 4. Deployment Option A: Render Blueprint (Recommended)

The repository includes a ready-to-use [render.yaml](file:///e:/backend3-helping-services/render.yaml) blueprint declaring the web service, build commands, and variables.

1. Log in to [dashboard.render.com](https://dashboard.render.com/).
2. Click **New +** in the top navigation and select **Blueprint**.
3. Connect your repository (`backend3-helping-services`).
4. Render will parse `render.yaml` and display the service `backend3-helping-services`.
5. Enter the sensitive environment variables marked `sync: false` (Database URLs, Redis credentials, API keys).
6. Click **Apply**.
7. Render will build and deploy your service automatically.

---

## 5. Deployment Option B: Manual Web Service Setup

If you prefer configuring the Web Service manually via the Render UI:

1. Click **New +** → **Web Service**.
2. Select your repository.
3. Configure the service settings:
   - **Name**: `backend3-helping-services`
   - **Region**: `Singapore` (or the region closest to your users / databases)
   - **Branch**: `main`
   - **Runtime**: `Node`
   - **Build Command**:
     ```bash
     npm install && npm run build
     ```
   - **Start Command**:
     ```bash
     npm start
     ```
   - **Plan**: `Starter` (or `Free`)
4. Expand **Advanced Settings**:
   - **Health Check Path**: `/ping`
   - **Auto-Deploy**: `Yes`
5. Click **Add Environment Variable** and populate the variables listed in the section below.
6. Click **Create Web Service**.

---

## 6. Environment Variables Reference

Configure these environment variables in your Render Dashboard (**Settings** → **Environment**):

### General & Server Settings

| Variable      | Suggested Value | Description                      |
| :------------ | :-------------- | :------------------------------- |
| `NODE_ENV`    | `production`    | Enables production optimizations |
| `ENVIRONMENT` | `production`    | App operational environment      |
| `HOST`        | `0.0.0.0`       | Server host binding              |
| `PORT`        | `10000`         | Render standard port             |
| `DEBUG`       | `false`         | Disable verbose debug logging    |
| `API_V1_STR`  | `/api/v1`       | API base prefix                  |

### Security & Secrets

| Variable                   | Suggested Value                                                                                                                                           | Description                        |
| :------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------- |
| `JWT_SECRET`               | _(64-char random hex)_                                                                                                                                    | Partner token signing secret       |
| `JWT_EXPIRES_IN`           | `7d`                                                                                                                                                      | Token expiry duration              |
| `OTP_EXPIRES_IN_MINUTES`   | `10`                                                                                                                                                      | Delivery handshake OTP TTL         |
| `PARTNER_PORTAL_SECRET`    | _(Secret key)_                                                                                                                                            | Inter-service shared secret        |
| `ADMIN_SUB_BACKEND_SECRET` | _(Secret key)_                                                                                                                                            | Admin sub-backend shared secret    |
| `BACKEND_CORS_ORIGINS`     | `["https://helper-fullstack-backend-selc.onrender.com","https://backend2-helping-serivce.onrender.com","https://backend3-helping-services.onrender.com"]` | JSON array or comma-separated URLs |

### Inter-Service Microservices URLs

| Variable                    | Production Value                                     | Description                                   |
| :-------------------------- | :--------------------------------------------------- | :-------------------------------------------- |
| `MAIN_BACKEND_URL`          | `https://helper-fullstack-backend-selc.onrender.com` | Main Core Backend (Port 8000 on Render)       |
| `TELEMETRY_SUB_BACKEND_URL` | `https://backend2-helping-serivce.onrender.com`      | Backend 2: Telemetry & Live Tracking          |
| `BACKEND2_URL`              | `https://backend2-helping-serivce.onrender.com`      | Sub-Backend 2 Alias                           |
| `BACKEND3_URL`              | `https://backend3-helping-services.onrender.com`     | Sub-Backend 3 (Current Partner Fleet Service) |
| `BACKEND4_URL`              | `https://backend3-helping-services.onrender.com`     | Sub-Backend 4 Integration Endpoint            |

### Interconnected MongoDB Databases

| Variable                | Value                                        | Description                            |
| :---------------------- | :------------------------------------------- | :------------------------------------- |
| `MONGODB_URL`           | `mongodb+srv://.../helping_services_partner` | Default connection URI                 |
| `MONGODB_CORE_URL`      | `mongodb+srv://.../helping_sub3_core`        | Core DB (Users, Master Catalog Hubs)   |
| `MONGODB_PARTNER_URL`   | `mongodb+srv://.../helping_services_partner` | Partner Fleet & Operations DB          |
| `MONGODB_MAX_POOL_SIZE` | `50`                                         | Maximum socket pool connections        |
| `MONGODB_MIN_POOL_SIZE` | `10`                                         | Minimum active socket pool connections |

### Upstash Redis (Distributed Locks & Telemetry Cache)

| Variable                   | Value                                     | Description                 |
| :------------------------- | :---------------------------------------- | :-------------------------- |
| `UPSTASH_REDIS_REST_URL`   | `https://frank-panther-202028.upstash.io` | Upstash Redis REST endpoint |
| `UPSTASH_REDIS_REST_TOKEN` | _(Your Upstash REST Token)_               | Read/Write Bearer token     |
| `REDIS_URL`                | `rediss://...`                            | Optional TLS Redis URI      |

### Email & Notifications (SMTP)

| Variable                       | Value                                              | Description                              |
| :----------------------------- | :------------------------------------------------- | :--------------------------------------- |
| `SMTP_HOST`                    | `smtp.gmail.com`                                   | Gmail SMTP server                        |
| `SMTP_PORT`                    | `465`                                              | SSL Port                                 |
| `SMTP_SECURE`                  | `true`                                             | Enforce TLS/SSL                          |
| `SMTP_USER`                    | `helpingservicesteam@gmail.com`                    | Email address                            |
| `SMTP_PASS`                    | `your-16-char-app-password`                        | Gmail App Password (not Google password) |
| `SMTP_FROM`                    | `Helping Services <helpingservicesteam@gmail.com>` | Sender header                            |
| `SOS_ALERT_NOTIFICATION_EMAIL` | `helpingservicesteam@gmail.com`                    | SOS dispatch notifications               |

### Google Cloud & Mapping APIs

| Variable                       | Format / Notes                                   | Description                       |
| :----------------------------- | :----------------------------------------------- | :-------------------------------- |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | `partner-kyc-service@...iam.gserviceaccount.com` | GCP Service Account               |
| `GOOGLE_PRIVATE_KEY`           | Multiline PEM key (see note below)               | RSA Private Key                   |
| `GOOGLE_SHEET_ID`              | `1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms`   | Live Partner Records Google Sheet |
| `GOOGLE_DRIVE_FOLDER_ID`       | _(Folder ID)_                                    | KYC Document Storage Folder       |
| `GOOGLE_MAPS_API_KEY`          | _(API Key)_                                      | Google Distance & Directions API  |
| `MAPPLS_API_KEY`               | `epdccakxxpiaskznoidkzaqidtjaawiodxbl`           | Mappls Static REST Key            |
| `MAPPLS_CLIENT_SECRET`         | _(Optional or client secret if using OAuth)_     | Mappls Auth                       |

> [!TIP]
> **Formatting `GOOGLE_PRIVATE_KEY` in Render:**
> Render's dashboard natively supports multiline strings in the Environment Variable text area. You can copy the exact multi-line private key directly:
>
> ```text
> -----BEGIN PRIVATE KEY-----
> MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC...
> ...
> -----END PRIVATE KEY-----
> ```
>
> `src/config/env.ts` automatically converts any escaped `\n` to real newlines, so both escaped single-line and multiline PEM keys work seamlessly.

---

## 7. WebSocket Configuration on Render

Render Web Services natively support persistent WebSocket connections:

- **No separate port or proxy required**: The WebSocket server runs on the same HTTP server port.
- **Protocol**: Connections automatically upgrade over HTTPS (`wss://`).
- **Endpoint**:
  ```text
  wss://<your-render-subdomain>.onrender.com/ws/partner?token=<JWT_TOKEN>
  ```
- **Heartbeat & Keepalive**: Render terminates connections idle for >55 seconds. The backend has a built-in 30-second ping/pong heartbeat in [partner-ws.server.ts](file:///src/websocket/partner-ws.server.ts) to keep connections active.

---

## 8. Post-Deployment Verification & Testing

Once Render shows **"Your service is live 🎉"**, verify the deployment:

### 1. Check Live Ping Probe

```bash
curl -i https://<your-service>.onrender.com/ping
```

Expected response (`HTTP/1.1 200 OK`):

```json
{
  "success": true,
  "message": "pong",
  "service": "Helping Services Partner Sub-Backend",
  "status": "healthy",
  "timestamp": "2026-11-27T21:35:00.000Z",
  "uptimeSeconds": 42
}
```

### 2. Check Database Connectivity & Service Health

```bash
curl -i https://<your-service>.onrender.com/api/v1/health
```

Expected response:

```json
{
  "success": true,
  "service": "Helping Services Partner Sub-Backend",
  "status": "healthy",
  "database": {
    "status": "connected",
    "core": "connected",
    "partner": "connected"
  }
}
```

### 3. Test Partner WebSocket Connection

Using `wscat` or a WebSocket client:

```bash
npx wscat -c "wss://<your-service>.onrender.com/ws/partner?token=YOUR_JWT_TOKEN"
```

---

## 9. Troubleshooting Common Issues

### Issue 1: Deployment fails with `MongoServerSelectionError`

- **Cause**: MongoDB Atlas has not whitelisted Render's dynamic IP addresses.
- **Solution**: Follow [Section 3](#3-crucial-pre-deployment-setup-mongodb-atlas-ip-whitelist) and ensure `0.0.0.0/0` is added to Network Access in MongoDB Atlas.

### Issue 2: `Invalid private key` or Google API Auth failure

- **Cause**: Private key formatting got truncated or newlines were stripped.
- **Solution**: Check Render's `GOOGLE_PRIVATE_KEY` environment variable. Ensure the `-----BEGIN PRIVATE KEY-----` and `-----END PRIVATE KEY-----` header and footer are included.

### Issue 3: CORS error on frontend

- **Cause**: Frontend URL is not in `BACKEND_CORS_ORIGINS`.
- **Solution**: Set `BACKEND_CORS_ORIGINS` to include your frontend URL (e.g., `["https://helping-services-partner.vercel.app"]` or comma-separated `https://helping-services-partner.vercel.app`).
