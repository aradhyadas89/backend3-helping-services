# Helping Services Partner Sub-Backend (`backend3-helping-services`)

> **Enterprise Partner Operations Engine, Atomic Order Acceptance, Dual-Phase OTP Handshakes, Shift & Duty Roster, 5:1 Online-to-Offline Fairness Balancer, Virtual Wallet Ledger & Real-Time WebSocket Microservice.**  
> Built with **Node.js 22 LTS**, **Express.js**, and **TypeScript**, engineered as the dedicated **Partner Side Sub-Backend** of the [Helping Services Ecosystem](file:///E:/Helper-FullStack-Backend).

---

## 1. System Overview & Multi-Side Topology

In the **Helping Services** ecosystem, the architecture is divided across three dedicated backend tiers:
1. **Main Backend (`Helper-FullStack-Backend`, Port 8000)**: Customer authentication, catalog discovery, cart dwell scoring, and payment gateway webhooks.
2. **Telemetry Sub-Backend (`backend2-helping-service`, Port 8001)**: High-throughput GPS streaming, fleet geospatial geofencing, device integrity detection, and user behavioral ML.
3. **Partner Sub-Backend (`backend3-helping-services`, Port 8002 - THIS SERVICE)**: Dedicated partner operations portal, atomic order acceptance mutex, offline cash collections, campus hub product pickups, customer delivery OTP handshakes, shift roster duty management, 5:1 fairness ratio balance, virtual wallet ledger, and real-time partner WebSockets.

```
                           +-------------------------------------+
                           |            CLIENT PLATFORMS         |
                           +-------------------------------------+
                             |                 |               |
                             v                 v               v
                   +------------------+ +-------------+ +---------------+
                   | User App (P8000) | | Admin Panel | | Partner App   |
                   | Customer Journey | | Hub Monitor | | Portal & App  |
                   +------------------+ +-------------+ +---------------+
                             |                 |               |
                             |                 |               v
                             |                 |   +===========================+
                             |                 |   |   PARTNER SUB-BACKEND     |
                             |                 |   |  (Port 8002 - Node22+TS)  |
                             |                 |   +===========================+
                             |                 |      |       |       |       |
                             |                 |      |       |       |       v
                             v                 v      v       v       v  +------------+
               +======================================================+  | Partner WS |
               |          3 INTERCONNECTED MONGODB DATABASES          |  | /ws/partner|
               +======================================================+  +------------+
               |  1. Core DB (helping_services_core)                  |
               |  2. Catalog DB (helping_services_catalog)            |
               |  3. Analytics & Operations DB (orders, partners,     |
               |     wallets, shifts, issues, ratings)                |
               +======================================================+
```

---

## 2. Core Functional Pillars

### 2.1 Partner Identity, KYC & Passwordless OTP Authentication
- **Campus Partner Onboarding**: Captures name, email, phone, college roll number, department, emergency contacts, and transport mode (`cycle` | `walk`).
- **Passwordless Email OTP**: Secure 6-digit numeric login OTPs (10-minute expiry, max 5 attempts).
- **JWT Session Security**: RBAC role enforcement (`partner`), Bearer authentication, and distributed Redis token blacklisting upon logout.

### 2.2 Shift & Duty Roster Engine
- **Clock-In / Clock-Out**: Records shift start, starting GPS coordinates, and device battery level. Automatically marks partner `isOnline: true`.
- **Break Mode**: Allows partners to pause duty for meals or rest without resetting their daily shift history or losing tier progression streak.
- **Active Order Lockout**: Prevents ending a shift or pausing duty while an active order is assigned.

### 2.3 Atomic Order Acceptance & Distributed Mutex Lock
- **Race Condition Prevention**: Employs an atomic distributed lock (`lock:order:${orderId}`) via Redis `SETNX` (with in-memory fallback). When multiple partners tap **Accept** simultaneously, exactly one partner wins the lock and receives assignment.
- **2.5 km Dispatch Radius Filter**: Discovers pending orders within 2.5 km concentric bands with mode-specific travel ETAs.

### 2.4 Dual-Phase OTP Handshakes & Fulfillment Cycle
- **Phase 1 (Offline COD Orders)**:
  1. Partner navigates to user location.
  2. Partner marks arrival (`POST /partner/orders/:orderId/reached` stage=`cash`).
  3. Customer provides 6-digit Cash OTP. Partner verifies OTP $\rightarrow$ cash collected, held in partner `pendingCashHold`.
- **Phase 2 (Campus Hub Pickup)**:
  1. Partner proceeds to Campus Fulfillment Hub/Vendor.
  2. Partner confirms physical product pickup (`POST /partner/orders/:orderId/confirm-pickup`). Status transitions to `DELIVERY_IN_PROGRESS`.
- **Phase 3 (Customer Delivery)**:
  1. Partner arrives at customer delivery address.
  2. Customer provides final 6-digit Delivery OTP.
  3. Partner submits OTP $\rightarrow$ order transitions to `DELIVERED`, active lock released, delivery fee instantly credited to Partner Virtual Wallet.

### 2.5 5:1 Online-to-Offline Fairness Balancer & Cash-In-Hand Limit
- **Anti-Cash-Hoarding Protection**: Partners must complete **5 online prepaid deliveries** to earn the eligibility to accept **1 offline cash-on-delivery trip**.
- **₹500 Cash Hold Ceiling**: If partner's accumulated physical cash hold reaches ₹500, cash orders are locked until deposited at a campus kiosk.

### 2.6 Double-Entry Virtual Wallet & Settlement Ledger
- **Virtual Balance Ledger**: Tracks delivery fee earnings, bonuses, tips, and penalty deductions.
- **Tier-Based Earning Boost**:
  - **Bronze**: ₹15 base pay.
  - **Silver**: ₹18 base pay (20% bonus).
  - **Gold**: ₹22 base pay (46% bonus).
- **Cash Deposit Reconciliation**: Partners deposit physical cash at campus drop kiosks and clear `pendingCashHold`.
- **Withdrawal Requests**: Direct payouts to UPI VPA or Bank Account.

### 2.7 Real-Time Partner WebSocket Channel (`/ws/partner`)
- Instant bi-directional WebSocket connection for active partners.
- Broadcasts real-time events: `ORDER_OFFER`, `ORDER_ASSIGNED`, `ORDER_CANCELLED`, `WALLET_CREDITED`, and `SOS_ACKNOWLEDGED`.

### 2.8 Safety, Incident Reporting & Emergency SOS
- In-transit delivery issue reporting (`CAMPUS_GATE_CLOSED`, `CUSTOMER_UNREACHABLE`, `WRONG_ADDRESS`).
- Emergency SOS broadcast (`POST /partner/sos`): Captures emergency type, high-precision GPS coordinates, and alerts dispatchers and emergency contacts.

---

## 3. API Endpoints Reference

All endpoints are mounted under `/api/v1`:

### 3.1 Health & Diagnostics (`/api/v1/health`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Service health, DB readiness, active WS connections | None |

### 3.2 Authentication (`/api/v1/auth`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register` | Register delivery partner & initialize wallet | None |
| `POST` | `/api/v1/auth/login/request-otp` | Request passwordless login OTP via email | None |
| `POST` | `/api/v1/auth/login/verify-otp` | Verify OTP and obtain JWT Bearer token | None |
| `POST` | `/api/v1/auth/logout` | Invalidate session & blacklist JWT | `Bearer` |
| `GET` | `/api/v1/auth/me` | Fetch authenticated partner profile | `Bearer` |
| `PATCH` | `/api/v1/auth/profile` | Update allowed partner profile fields | `Bearer` |

### 3.3 Duty & Location (`/api/v1/partner`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/partner/duty/toggle` | Toggle online/offline status with GPS coordinates | `Bearer` |
| `POST` | `/api/v1/partner/location` | High-frequency GPS ping update & telemetry stream | `Bearer` |
| `PATCH` | `/api/v1/partner/transport-mode` | Switch transport mode (`cycle` vs `walk`) | `Bearer` |
| `GET` | `/api/v1/partner/duty-status` | Current duty and availability status | `Bearer` |

### 3.4 Order Operations & Handshakes (`/api/v1/partner/orders`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/partner/orders/incoming` | Discover pending order offers within 2.5km | `Bearer` |
| `POST` | `/api/v1/partner/orders/:orderId/accept` | Accept order with atomic distributed mutex lock | `Bearer` |
| `POST` | `/api/v1/partner/orders/:orderId/reject` | Reject order offer | `Bearer` |
| `GET` | `/api/v1/partner/orders/active` | Retrieve ongoing active trip for partner | `Bearer` |
| `POST` | `/api/v1/partner/orders/:orderId/reached` | Mark arrival for cash collection or delivery | `Bearer` |
| `POST` | `/api/v1/partner/orders/:orderId/verify-cash-otp` | Verify 6-digit cash collection OTP from user | `Bearer` |
| `POST` | `/api/v1/partner/orders/:orderId/confirm-pickup` | Confirm product pickup from campus hub | `Bearer` |
| `POST` | `/api/v1/partner/orders/:orderId/verify-delivery-otp` | Verify 6-digit delivery OTP & finalize order | `Bearer` |
| `POST` | `/api/v1/partner/orders/:orderId/mercy-extension` | Request one-time travel timer extension | `Bearer` |

### 3.5 Shift & Duty Roster (`/api/v1/partner/shift`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/partner/shift/start` | Clock-in and start duty shift | `Bearer` |
| `POST` | `/api/v1/partner/shift/end` | Clock-out and complete duty shift | `Bearer` |
| `POST` | `/api/v1/partner/shift/break` | Pause or resume duty break | `Bearer` |
| `GET` | `/api/v1/partner/shift/current` | View currently active or paused shift | `Bearer` |
| `GET` | `/api/v1/partner/shift/history` | Paginated shift logs & online hours | `Bearer` |

### 3.6 Virtual Wallet & Cash Settlement (`/api/v1/partner/wallet`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/partner/wallet` | Virtual balance, pending cash hold, ledger | `Bearer` |
| `GET` | `/api/v1/partner/wallet/ratio-status` | 5:1 Online-to-Offline order fairness tracker | `Bearer` |
| `PUT` | `/api/v1/partner/wallet/payout-details` | Configure UPI VPA or Bank Account | `Bearer` |
| `POST` | `/api/v1/partner/wallet/withdraw` | Request payout withdrawal | `Bearer` |
| `POST` | `/api/v1/partner/wallet/reconcile-cash` | Reconcile cash deposit at campus kiosk | `Bearer` |

### 3.7 Performance & Tier Progression (`/api/v1/partner/performance`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/partner/performance` | Delivery stats, rating, reputation & tier prog. | `Bearer` |

### 3.8 Issues & Emergency SOS (`/api/v1/partner/issues`, `/api/v1/partner/sos`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/partner/issues` | Report operational in-transit delivery issue | `Bearer` |
| `POST` | `/api/v1/partner/sos` | Trigger critical emergency SOS broadcast | `Bearer` |

---

## 4. Setup, Installation & Verification

### 4.1 Prerequisites
- Node.js $\ge 22.0.0$
- npm $\ge 10.0.0$
- MongoDB $\ge 6.0$ (or MongoDB Atlas)
- Redis / Upstash Redis (optional, in-memory fallback enabled)

### 4.2 Installation
```bash
git clone https://github.com/aradhyadas89/backend3-helping-services.git
cd backend3-helping-services
npm install
```

### 4.3 Environment Configuration
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```

### 4.4 Development Server
```bash
npm run dev
```

### 4.5 Production Build & Start
```bash
npm run build
npm start
```

### 4.6 Automated Test Suite Execution
```bash
npm test
```
All 5 test suites (Auth, Order, Wallet, Shift, SOS) execute against in-memory MongoDB (`mongodb-memory-server`) with 100% passing results:
```
Test Suites: 5 passed, 5 total
Tests:       13 passed, 13 total
Snapshots:   0 total
Time:        9.179 s
```

---

## 5. Engineering Documentation Deep-Dives

- 📘 **[`rule.md`](file:///e:/backend3-helping-services/rule.md)**: Partner business logic, KYC policies, 5:1 fairness constraints, cash hold thresholds, and SOS escalation protocols.
- 🏗️ **[`arcitrauture.md`](file:///e:/backend3-helping-services/arcitrauture.md)**: System topology, sequence diagrams, distributed mutex locks, and multi-database data flows.
- 🧠 **[`algorithms.md`](file:///e:/backend3-helping-services/algorithms.md)**: Mathematical formulations, pseudo-code, and complexity analysis for all 10 core algorithms.
