# Helping Services Partner Sub-Backend (`backend3-helping-services`)

> **Enterprise Partner Operations Engine, Atomic Order Acceptance, Dual-Phase OTP Handshakes, Shift & Duty Roster, 5:1 Online-to-Offline Fairness Balancer, Virtual Wallet Ledger & Real-Time WebSocket Microservice.**  
> Built with **Node.js 22 LTS**, **Express.js**, and **TypeScript**, engineered as the dedicated **Partner Side Sub-Backend** of the [Helping Services Ecosystem](file:///E:/Helper-FullStack-Backend).

---

## 1. System Overview & Multi-Side Topology

In the **Helping Services** ecosystem, the architecture is divided across three dedicated backend tiers running on specialized ports:
1. **Main Backend (`Helper-FullStack-Backend`, Port 8000)**: Customer authentication, catalog discovery, cart dwell scoring, and payment gateway webhooks.
2. **Telemetry Sub-Backend (`backend2-helping-service`, Port 8001)**: High-throughput GPS streaming, fleet geospatial geofencing, device integrity detection, and user behavioral ML.
3. **Partner Sub-Backend (`backend3-helping-services`, Port 8002 - THIS SERVICE)**: Dedicated partner operations portal, comprehensive KYC onboarding, Google Drive & Sheet integrations, 6-digit `Pxxxxx` ID generator, admin approval state machine, atomic order acceptance mutex, offline cash collections, campus hub product pickups, customer delivery OTP handshakes, shift roster duty management, 5:1 fairness ratio balance, virtual wallet ledger with independent online/offline earnings, ₹100 minimum withdrawal, and real-time partner WebSockets.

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
               |          2 INTERCONNECTED MONGODB DATABASES          |  | /ws/partner|
               +======================================================+  +------------+
               |  1. Database 1: Core Platform DB (Core Users, Master |
               |     Identity, Product Catalog, Pickup Hubs)          |
               |  2. Database 2: Partner Fleet DB (Partners, KYC,     |
               |     Orders, Wallets, Shifts, Issues, Telemetry)      |
               +======================================================+
```

---

## 2. Core Functional Pillars

### 2.1 Partner KYC Onboarding, Drive Storage & Google Sheet Sync
- **Comprehensive Applicant Intake**: Captures `name`, `gender` (`male` | `female` | `other`), `phoneNumber`, `address`, `email`, `aadharNumber` (12-digit Indian Aadhaar), `panCardNumber` (valid PAN format), and `collegeName`.
- **Pre-KYC Email Verification**: Requires verifying the email with a 6-digit numeric OTP before submitting KYC documents.
- **Mandatory Document Uploads**: Ingests Aadhaar card photo, PAN card photo, and live facial selfie capture photo.
- **Google Drive & Sheets Integration**:
  - Automatically uploads document photos to Google Drive, generating permanent audit URLs.
  - Appends applicant details and photo links as structured rows into the Operations Google Sheet.
  - Surfaces applications directly to the Admin Management Panel.
- **Post-KYC State**:
  - Returns a "Thank you for joining us" prompt instructing the applicant to await administrative approval.
  - Dispatches an automated email confirming receipt and notifying them to await their 6-digit Partner ID and initial password.

### 2.2 Admin Approval Pipeline & 6-Digit `Pxxxxx` ID Generation
- **Pending Application Queue**: Accessible by administrators at `/api/v1/admin/partners/pending`.
- **Administrative Approval (`POST /api/v1/admin/partners/:partnerId/approve`)**:
  - Automatically calculates the next sequential 6-digit Partner ID (`P` + 5 digits, e.g. `P10001`, `P10002`).
  - Generates a secure initial temporary password, hashed using `bcryptjs` ($\ge 10$ rounds).
  - Updates partner status to `approved` and synchronizes `APPROVED` to the Google Sheet.
  - Sends an official Welcome Email containing the 6-digit Partner ID and password with guidance to change it upon first login.
- **Administrative Rejection (`POST /api/v1/admin/partners/:partnerId/reject`)**:
  - Captures administrative reason and updates status to `rejected` in MongoDB and Google Sheet.
  - Dispatches a compassionate *"Sorry, better luck next time"* email with the rejection reason.

### 2.3 Credential Management & Password Lifecycle
- **Dual-Identifier Login (`POST /api/v1/auth/login`)**: Supports login via either the 6-digit Partner ID (`Pxxxxx`) or registered email + password.
- **Forgot Password Flow (`POST /api/v1/auth/forgot-password/*`)**: Secure 6-digit email OTP verification for password resets.
- **In-App Password Change (`PATCH /api/v1/auth/change-password`)**: Protected password rotation requiring current password verification.
- **Account Soft Deletion (`DELETE /api/v1/auth/account`)**: Clean soft-delete protocol marking `isDeleted: true` and terminating active sessions.

### 2.4 App Open, Duty & Device Telemetry
- **App Open Telemetry (`POST /api/v1/partner/app-event`)**:
  - Records whether the application was opened while the partner was **online or offline**.
  - Tracks battery percentage ($0 - 100\%$) and device charging state.
  - Ingests background real-time GPS coordinates.
  - Stores events both in partner live state and the append-only `PartnerTelemetry` collection.

### 2.5 Wallet Activation, Dual-Stream Earnings & Escrow Withdrawals
- **First-Time Wallet Activation**:
  - Wallet balance is initially visible as a teaser/incentive preview but locked for withdrawals until activated.
  - Activation requires submitting payout credentials: **UPI ID** or **Bank Account** (Account Number, IFSC, Account Holder Name, Bank Name).
  - Submissions are logged to the Google Sheet and submitted to the Admin Panel.
- **Independent Online vs Offline Earnings**:
  - Tracks `onlineEarnings` (from prepaid orders) and `offlineEarnings` (from COD orders) independently.
  - Exposes `combinedTotalEarnings` as the verified sum.
- **Strict ₹100 Minimum Withdrawal**:
  - Payout withdrawals (`POST /api/v1/partner/wallet/withdraw`) strictly enforce `amount >= 100`.
  - On request, the amount is immediately deducted from `virtualBalance` and moved to `pendingWithdrawal`.
  - Synced to the Google Sheet for disbursement.
- **Admin Payout Settlement**:
  - Admin approval settles the withdrawal and deducts from `pendingWithdrawal`.
  - Admin rejection refunds the amount back to `virtualBalance`.

### 2.6 Shift & Duty Roster Engine
- **Clock-In / Clock-Out**: Records shift start, starting GPS coordinates, and device battery level. Automatically marks partner `isOnline: true`.
- **Break Mode**: Allows partners to pause duty for meals or rest without resetting daily shift logs or losing tier progression streak.
- **Active Order Lockout**: Prevents ending a shift or pausing duty while an active order is assigned.

### 2.7 Atomic Order Acceptance & Distributed Mutex Lock
- **Race Condition Prevention**: Employs an atomic distributed lock (`lock:order:${orderId}`) via Redis `SETNX` (with in-memory fallback). When multiple partners tap **Accept** simultaneously, exactly one partner wins the lock and receives assignment.
- **2.5 km Dispatch Radius Filter**: Discovers pending orders within 2.5 km concentric bands with mode-specific travel ETAs.

### 2.8 Dual-Phase OTP Handshakes & Fulfillment Cycle
- **Phase 1 (Offline COD Orders)**: Customer provides 6-digit Cash OTP $\rightarrow$ partner verifies OTP $\rightarrow$ cash collected, held in partner `pendingCashHold`.
- **Phase 2 (Campus Hub Pickup)**: Partner proceeds to Campus Fulfillment Hub and confirms physical product pickup.
- **Phase 3 (Customer Delivery)**: Customer provides final 6-digit Delivery OTP $\rightarrow$ partner verifies OTP $\rightarrow$ order marked `DELIVERED`, delivery fee credited to Partner Virtual Wallet.

### 2.9 5:1 Online-to-Offline Fairness Balancer & Cash-In-Hand Limit
- **Anti-Cash-Hoarding Protection**: Partners must complete **5 online prepaid deliveries** to earn the eligibility to accept **1 offline cash-on-delivery trip**.
- **₹500 Cash Hold Ceiling**: If partner's accumulated physical cash hold reaches ₹500, cash orders are locked until deposited at a campus kiosk.

### 2.10 Real-Time Partner WebSocket Channel (`/ws/partner`)
- Instant bi-directional WebSocket connection for active partners.
- Broadcasts real-time events: `ORDER_OFFER`, `ORDER_ASSIGNED`, `ORDER_CANCELLED`, `WALLET_CREDITED`, and `SOS_ACKNOWLEDGED`.

### 2.11 Safety, Incident Reporting & Emergency SOS
- In-transit delivery issue reporting (`CAMPUS_GATE_CLOSED`, `CUSTOMER_UNREACHABLE`, `WRONG_ADDRESS`).
- Emergency SOS broadcast (`POST /partner/sos`): Captures emergency type, high-precision GPS coordinates, and alerts dispatchers and emergency contacts.

---

## 3. Complete API Endpoints Reference

All endpoints are mounted under `/api/v1`:

### 3.1 Health & Diagnostics (`/api/v1/health`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Service health, DB readiness, active WS connections | None |

### 3.2 Authentication & KYC (`/api/v1/auth`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register/send-otp` | Send email verification OTP for partner registration | None |
| `POST` | `/api/v1/auth/register/verify-otp` | Verify registration email OTP | None |
| `POST` | `/api/v1/auth/register/submit-kyc` | Submit full KYC: Aadhaar, PAN, College, Photos to Drive & Sheet | None |
| `POST` | `/api/v1/auth/login` | Login with 6-digit Partner ID (`Pxxxxx`) or email + password | None |
| `POST` | `/api/v1/auth/forgot-password/request-otp` | Request password reset OTP to email | None |
| `POST` | `/api/v1/auth/forgot-password/reset` | Reset password using verified OTP | None |
| `PATCH` | `/api/v1/auth/change-password` | Change password with current password verification | `Bearer` |
| `DELETE` | `/api/v1/auth/account` | Soft-delete partner account | `Bearer` |
| `POST` | `/api/v1/auth/logout` | Invalidate session & blacklist JWT token | `Bearer` |
| `GET` | `/api/v1/auth/me` | Fetch authenticated partner profile | `Bearer` |
| `PATCH` | `/api/v1/auth/profile` | Update allowed partner profile fields | `Bearer` |

### 3.3 Admin Operations (`/api/v1/admin`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/admin/partners/pending` | Fetch pending KYC applicants for review | `Admin` |
| `POST` | `/api/v1/admin/partners/:partnerId/approve` | Approve partner, generate 6-digit `Pxxxxx` ID & send email | `Admin` |
| `POST` | `/api/v1/admin/partners/:partnerId/reject` | Reject partner with reason & send notice email | `Admin` |
| `POST` | `/api/v1/admin/payouts/:transactionId/approve` | Approve withdrawal payout and deduct pending escrow | `Admin` |
| `POST` | `/api/v1/admin/payouts/:transactionId/reject` | Reject withdrawal payout and refund to partner wallet | `Admin` |

### 3.4 Duty, Location & Telemetry (`/api/v1/partner`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/partner/app-event` | Log app open/background, offline/online state, battery % | `Bearer` |
| `GET` | `/api/v1/partner/telemetry` | View telemetry event history | `Bearer` |
| `POST` | `/api/v1/partner/duty/toggle` | Toggle online/offline status with GPS coordinates | `Bearer` |
| `POST` | `/api/v1/partner/location` | High-frequency GPS ping update & telemetry stream | `Bearer` |
| `PATCH` | `/api/v1/partner/transport-mode` | Switch transport mode (`cycle` vs `walk`) | `Bearer` |
| `GET` | `/api/v1/partner/duty-status` | Current duty and availability status | `Bearer` |

### 3.5 Order Operations & Handshakes (`/api/v1/partner/orders`)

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

### 3.6 Shift & Duty Roster (`/api/v1/partner/shift`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/partner/shift/start` | Clock-in and start duty shift | `Bearer` |
| `POST` | `/api/v1/partner/shift/end` | Clock-out and complete duty shift | `Bearer` |
| `POST` | `/api/v1/partner/shift/break` | Pause or resume duty break | `Bearer` |
| `GET` | `/api/v1/partner/shift/current` | View currently active or paused shift | `Bearer` |
| `GET` | `/api/v1/partner/shift/history` | Paginated shift logs & online hours | `Bearer` |

### 3.7 Virtual Wallet & Cash Settlement (`/api/v1/partner/wallet`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/partner/wallet` | Virtual balance, online/offline breakdown, cash hold | `Bearer` |
| `POST` | `/api/v1/partner/wallet/activate` | Activate wallet via UPI ID or Bank Account submission | `Bearer` |
| `GET` | `/api/v1/partner/wallet/ratio-status` | 5:1 Online-to-Offline order fairness tracker | `Bearer` |
| `PUT` | `/api/v1/partner/wallet/payout-details` | Update UPI VPA or Bank Account details | `Bearer` |
| `POST` | `/api/v1/partner/wallet/withdraw` | Request payout withdrawal (Min ₹100) | `Bearer` |
| `POST` | `/api/v1/partner/wallet/reconcile-cash` | Reconcile cash deposit at campus kiosk | `Bearer` |

### 3.8 Performance & Tier Progression (`/api/v1/partner/performance`)

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/partner/performance` | Delivery stats, rating, reputation & tier prog. | `Bearer` |

### 3.9 Issues & Emergency SOS (`/api/v1/partner/issues`, `/api/v1/partner/sos`)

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
All 7 test suites execute against in-memory MongoDB (`mongodb-memory-server`) with 100% passing results:
```
Test Suites: 7 passed, 7 total
Tests:       23 passed, 23 total
Snapshots:   0 total
Time:        15.078 s
```

---

## 5. Engineering Documentation Deep-Dives

- 📘 **[`rule.md`](file:///e:/backend3-helping-services/rule.md)**: Partner business logic, KYC policies, 5:1 fairness constraints, cash hold thresholds, wallet activation, and SOS escalation protocols.
- 🏗️ **[`arcitrauture.md`](file:///e:/backend3-helping-services/arcitrauture.md)**: System topology, sequence diagrams, distributed mutex locks, external Drive & Sheet sync, and multi-database data flows.
- 🧠 **[`algorithms.md`](file:///e:/backend3-helping-services/algorithms.md)**: Mathematical formulations, pseudo-code, and complexity analysis for all 13 core algorithms.
