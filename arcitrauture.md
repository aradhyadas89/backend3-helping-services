# Helping Services Partner Sub-Backend — Architecture (`arcitrauture.md`)

This document defines the architectural topology, distributed locking mechanisms, external integrations, multi-database routing, and cross-tier sequence diagrams powering **`backend3-helping-services`** (Partner Sub-Backend, Port 8002).

---

## 1. System Topology & Microservice Boundaries

```mermaid
flowchart TD
    subgraph Clients["Frontend Client Surfaces"]
        UserApp["Helping Services User App<br/>(Customer Ordering, P8000)"]
        PartnerPortal["Helping Services Partner Mobile App<br/>(Duty, Orders, Wallet, Telemetry)"]
        AdminHub["Admin Management Panel<br/>(Partner Approvals & Payouts)"]
    end

    subgraph Gateways["Ingress & Gateways"]
        Gateway["Cloudflare / Reverse Proxy"]
    end

    subgraph Services["Microservices Tier"]
        MainBackend["Main Backend (P8000)<br/>Helper-FullStack-Backend<br/>• Catalog & Products<br/>• User Cart & Orders Gateway"]
        TelemetryBackend["Telemetry Sub-Backend (P8001)<br/>backend2-helping-service<br/>• Live Map & Fleet Tracking<br/>• Geofence Zone Breaches"]
        PartnerBackend["Partner Sub-Backend (P8002)<br/>backend3-helping-services<br/>• Partner KYC & ID Generator<br/>• Atomic Order Acceptance<br/>• Dual-Phase OTP Handshakes<br/>• Wallet Ledger & Admin Settlement<br/>• App Open & Battery Telemetry"]
    end

    subgraph External["External Cloud Integrations"]
        GoogleDrive["Google Drive API<br/>(Aadhaar, PAN & Live Photos)"]
        GoogleSheets["Google Sheets API<br/>(Audit Rows & Payout Requests)"]
        EmailService["Nodemailer / SMTP Service<br/>(OTPs, Welcome & Payout Emails)"]
    end

    subgraph DataTier["Storage & Cache Tier"]
        RedisCluster["Upstash Redis / Distributed Mutex<br/>• Atomic Lock: lock:order:ORD-xxx<br/>• Token Blacklist & Rate Limiting"]
        CoreDB[("helping_services_core<br/>• Verified Users & Identity")]
        CatalogDB[("helping_services_catalog<br/>• Products & Pickup Hubs")]
        AnalyticsDB[("helping_services_analytics<br/>• Orders, Partners, Wallets<br/>• Shifts, Issues, Telemetry")]
    end

    PartnerPortal -->|REST & WSS| Gateway
    AdminHub -->|REST API| Gateway
    Gateway --> PartnerBackend
    PartnerBackend <-->|Distributed Mutex & Cache| RedisCluster
    PartnerBackend <--> AnalyticsDB
    PartnerBackend <--> CoreDB
    PartnerBackend <--> CatalogDB
    PartnerBackend -->|Upload Documents| GoogleDrive
    PartnerBackend -->|Sync Rows| GoogleSheets
    PartnerBackend -->|Dispatch Emails| EmailService
    PartnerBackend -->|Stream Location & SOS Alerts| TelemetryBackend
    PartnerBackend -->|Sync Order Transitions| MainBackend
```

---

## 2. Multi-Database Architecture & Namespace Segregation

The Partner Sub-Backend connects to the 3-database cluster using Mongoose connection pools with strict logical namespace boundaries:

```
+----------------------------------------------------------------------------------------------------+
| 1. CORE / IDENTITY DATABASE (helping_services_core)                                               |
+----------------------------------------------------------------------------------------------------+
| Responsibility: Master identity references, cross-tier user verifications, academic student records. |
| Collections accessed: `User`                                                                       |
+----------------------------------------------------------------------------------------------------+

+----------------------------------------------------------------------------------------------------+
| 2. PRODUCT CATALOG DATABASE (helping_services_catalog)                                             |
+----------------------------------------------------------------------------------------------------+
| Responsibility: Commercial product inventory, warehouse pickup hubs, SKU mappings.                 |
| Collections accessed: `Product`                                                                    |
+----------------------------------------------------------------------------------------------------+

+----------------------------------------------------------------------------------------------------+
| 3. ANALYTICS & FLEET OPERATIONS DATABASE (helping_services_analytics)                              |
+----------------------------------------------------------------------------------------------------+
| Responsibility: High-throughput orders, partner operational profiles, wallets, shifts, telemetry.  |
| Collections owned & managed:                                                                       |
|   - `Order`: Active orders, status state machines, OTP hashes, trip timers, assigned partners.     |
|   - `Partner`: Driver KYC, Aadhaar/PAN, photos, 6-digit Pxxxxx ID, password hash, 2dsphere GPS.   |
|   - `PartnerWallet`: Virtual balance, online vs offline earnings, pending withdrawal, ledger.      |
|   - `PartnerShift`: Duty shift clock-in/out records, break intervals, online hours logged.         |
|   - `PartnerIssue`: In-transit delivery incident tickets and emergency SOS distress alerts.       |
|   - `PartnerTelemetry`: App open events, battery %, charging state, offline/online open flags.     |
+----------------------------------------------------------------------------------------------------+
```

---

## 3. End-to-End Partner Onboarding & Admin Approval Sequence

```mermaid
sequenceDiagram
    autonumber
    actor P as Applicant Partner
    participant API as Partner Sub-Backend (P8002)
    participant Drive as Google Drive Service
    participant Sheet as Google Sheets Service
    participant Mail as Email Service (SMTP)
    participant DB as MongoDB (Analytics DB)
    actor Admin as Operations Admin

    P->>API: POST /api/v1/auth/register/send-otp (email)
    API->>Mail: Send 6-digit Email Verification OTP
    Mail-->>P: Email received with OTP

    P->>API: POST /api/v1/auth/register/verify-otp (email, otp)
    API-->>P: OTP Verified

    P->>API: POST /api/v1/auth/register/submit-kyc<br/>(Personal info, Aadhaar, PAN, College, Photos)
    API->>Drive: Upload Aadhaar, PAN & Live Selfie Photos
    Drive-->>API: Permanent Photo URLs returned
    API->>DB: Save Partner Record (approvalStatus = 'pending', kycStatus = 'submitted')
    API->>Sheet: Append KYC applicant row (All fields + Photo links)
    API->>Mail: Send "Thank you for joining us - under review" confirmation
    API-->>P: HTTP 201 Created ("Thank you for joining us. Await your 6-digit ID")

    Admin->>API: GET /api/v1/admin/partners/pending
    API-->>Admin: List pending applicants with photos & documents

    Admin->>API: POST /api/v1/admin/partners/:partnerId/approve
    API->>DB: Generate unique 6-digit Partner ID (P + 5 digits, e.g. P10001)
    API->>DB: Generate temporary password & hash with bcrypt
    API->>DB: Update partner to approvalStatus = 'approved'
    API->>Sheet: Update partner status to APPROVED
    API->>Mail: Send Welcome Email with Partner ID & Temporary Password
    API-->>Admin: Partner Approved Successfully

    P->>API: POST /api/v1/auth/login (partnerId: 'P10001', password)
    API-->>P: Login Successful (JWT Bearer Token issued)
```

---

## 4. Atomic Order Acceptance & Distributed Mutex Lock Sequence

```mermaid
sequenceDiagram
    autonumber
    actor P1 as Partner 1 (App)
    actor P2 as Partner 2 (App)
    participant API as Partner Sub-Backend (Port 8002)
    participant Redis as Redis Lock Manager
    participant DB as MongoDB (Analytics DB)
    participant WS as WebSocket Dispatcher

    P1->>API: POST /partner/orders/ORD-101/accept
    P2->>API: POST /partner/orders/ORD-101/accept (simultaneous)

    API->>Redis: SET lock:order:ORD-101 NX EX 15
    Note over API,Redis: Partner 1 acquires lock (returns OK)
    
    API->>Redis: SET lock:order:ORD-101 NX EX 15
    Note over API,Redis: Partner 2 rejected (returns null)
    API-->>P2: HTTP 409 Conflict (Order in progress by another partner)

    API->>DB: Query Order ORD-101 (Atomic verify status == SEARCHING_PARTNER)
    API->>DB: Update Order (assignedPartnerId = P1, status = PAYMENT_PENDING)
    API->>DB: Update Partner 1 (activeOrderId = ORD-101)
    API->>Redis: DEL lock:order:ORD-101 (Release lock)
    API->>WS: Broadcast ORDER_ASSIGNED to Partner 1
    API-->>P1: HTTP 200 OK (Order accepted, 1-min payment window started)
```

---

## 5. Dual-Phase Fulfillment State Machine

```mermaid
stateDiagram-v2
    [*] --> SEARCHING_PARTNER: Customer places order (Subtotal >= ₹30)
    SEARCHING_PARTNER --> PAYMENT_PENDING: Partner accepts offer (Mutex locked)
    
    state PaymentChoice <<choice>>
    PAYMENT_PENDING --> PaymentChoice: User selects payment within 60s
    PaymentChoice --> PAID: Online (Razorpay) verified
    PaymentChoice --> CASH_COLLECTION_IN_PROGRESS: Offline COD selected (5:1 verified)
    PAYMENT_PENDING --> CANCELLED_PAYMENT_TIMEOUT: 60s elapsed without selection

    state OfflinePhase {
        CASH_COLLECTION_IN_PROGRESS --> PARTNER_REACHED_DELIVERY: Partner arrives at user
        PARTNER_REACHED_DELIVERY --> CASH_COLLECTED: User provides 6-digit Cash OTP
    }

    CASH_COLLECTED --> PRODUCT_PICKED_UP: Partner picks up items from Campus Hub
    PAID --> PRODUCT_PICKED_UP: Partner picks up items from Campus Hub
    
    PRODUCT_PICKED_UP --> DELIVERY_IN_PROGRESS: Transit timer started (Mode-specific ETA)
    DELIVERY_IN_PROGRESS --> PARTNER_REACHED_DELIVERY: Partner arrives at delivery address
    PARTNER_REACHED_DELIVERY --> DELIVERED: User provides 6-digit Delivery OTP
    
    DELIVERED --> [*]: Partner virtual wallet credited with delivery earnings
```

---

## 6. App Open & Device Telemetry Sequence

```mermaid
sequenceDiagram
    autonumber
    actor P as Partner Mobile App
    participant API as Partner Sub-Backend (P8002)
    participant Telemetry as Telemetry Service
    participant DB as MongoDB (Analytics DB)

    P->>API: POST /api/v1/partner/app-event<br/>(eventType: 'app_open', isOnline: false, batteryPercentage: 78, isCharging: false, coords)
    API->>Telemetry: Process telemetry payload
    Telemetry->>DB: Update Partner (lastAppOpenAt, batteryPercentage, isCharging, lastKnownLocation)
    Telemetry->>DB: Append PartnerTelemetry historical log document
    API-->>P: HTTP 200 OK (Event logged successfully)
```

---

## 7. Wallet Activation & Two-Stage Escrow Payout Sequence

```mermaid
sequenceDiagram
    autonumber
    actor P as Partner
    participant API as Partner Sub-Backend (P8002)
    participant Sheet as Google Sheets Service
    participant DB as MongoDB (Analytics DB)
    actor Admin as Operations Admin

    Note over P,API: 1. First-Time Wallet Activation
    P->>API: POST /api/v1/partner/wallet/activate<br/>(payoutType: 'upi', upiId: 'partner@bank')
    API->>DB: Update PartnerWallet (isActivated = true, activationStatus = 'activated', payoutDetails)
    API->>Sheet: Append Wallet Activation Details row
    API-->>P: HTTP 200 OK (Wallet activated, balance unlocked)

    Note over P,API: 2. Withdrawal Request (Min ₹100)
    P->>API: POST /api/v1/partner/wallet/withdraw (amount: ₹200)
    API->>DB: Deduct ₹200 from virtualBalance, move to pendingWithdrawal
    API->>DB: Record transaction (status: 'pending', category: 'payout_withdrawal')
    API->>Sheet: Append Withdrawal Request row (Partner ID, ₹200, UPI ID)
    API-->>P: HTTP 200 OK (Withdrawal submitted, pending admin review)

    Note over Admin,API: 3. Admin Payout Settlement
    Admin->>API: POST /api/v1/admin/payouts/:txnId/approve
    API->>DB: Deduct ₹200 from pendingWithdrawal
    API->>DB: Mark transaction status = 'completed'
    API-->>Admin: HTTP 200 OK (Payout settled)
```
