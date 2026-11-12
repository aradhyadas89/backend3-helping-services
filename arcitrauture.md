# Helping Services Partner Sub-Backend — Architecture (`arcitrauture.md`)

This document defines the architectural topology, distributed locking mechanisms, multi-database routing, and cross-tier sequence diagrams powering **`backend3-helping-services`** (Partner Sub-Backend).

---

## 1. System Topology & Microservice Boundaries

```mermaid
flowchart TD
    subgraph Clients["Frontend Client Surfaces"]
        UserApp["Helping Services User App<br/>(Customer Ordering)"]
        PartnerPortal["Helping Services Partner Portal<br/>(Mobile & Web App)"]
        AdminHub["Admin Management Panel<br/>(Ops & Fleet Hub)"]
    end

    subgraph Gateways["Ingress & Gateways"]
        Gateway["Cloudflare / Reverse Proxy"]
    end

    subgraph Services["Microservices Tier"]
        MainBackend["Main Backend (P8000)<br/>Helper-FullStack-Backend<br/>• Catalog & Products<br/>• User Cart & Dwell Scoring<br/>• Auth & Orders Gateway"]
        TelemetryBackend["Telemetry Sub-Backend (P8001)<br/>backend2-helping-service<br/>• Live Map & Fleet Tracking<br/>• Geofence Zone Breaches<br/>• Device Integrity & ML"]
        PartnerBackend["Partner Sub-Backend (P8002)<br/>backend3-helping-services<br/>• Partner Identity & KYC<br/>• Atomic Order Acceptance<br/>• Dual-Phase OTP Handshakes<br/>• Shift & Duty Roster<br/>• 5:1 Online/Offline Balancer<br/>• Virtual Wallet Ledger"]
    end

    subgraph DataTier["Storage & Cache Tier"]
        RedisCluster["Upstash Redis / Distributed Mutex<br/>• Atomic Lock: lock:order:ORD-xxx<br/>• Token Blacklist & Rate Limiting"]
        CoreDB[("helping_services_core<br/>• Verified Users<br/>• Master Identity")]
        CatalogDB[("helping_services_catalog<br/>• Products & Inventory<br/>• Pickup Hubs")]
        AnalyticsDB[("helping_services_analytics<br/>• Orders & Status<br/>• Partner Profiles<br/>• Partner Wallets & Ledger<br/>• Shift Duty Logs<br/>• Partner Issues & SOS")]
    end

    PartnerPortal -->|HTTP/REST & WSS| Gateway
    Gateway --> PartnerBackend
    PartnerBackend <-->|Distributed Mutex & Cache| RedisCluster
    PartnerBackend <--> AnalyticsDB
    PartnerBackend <--> CoreDB
    PartnerBackend <--> CatalogDB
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
| Responsibility: High-throughput orders, partner operational profiles, wallets, shifts, issues.     |
| Collections owned & managed:                                                                       |
|   - `Order`: Active orders, status state machines, OTP hashes, trip timers, and assigned partners.  |
|   - `Partner`: Operational driver profile, transport mode, 2dsphere GPS, rating, reputation score.|
|   - `PartnerWallet`: Virtual earnings balance, pending physical cash hold, transaction ledger.     |
|   - `PartnerShift`: Duty shift clock-in/out records, break intervals, online hours logged.         |
|   - `PartnerIssue`: In-transit delivery incident tickets and emergency SOS distress alerts.       |
+----------------------------------------------------------------------------------------------------+
```

---

## 3. Atomic Order Acceptance & Distributed Mutex Lock Sequence

When an order is broadcast to candidate partners within the 2.5 km concentric ring, multiple partners may attempt to tap **Accept** simultaneously. The system uses a distributed mutex lock to guarantee that exactly one partner succeeds without double-assignment race conditions:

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

## 4. Dual-Phase Fulfillment State Machine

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

## 5. Partner WebSocket Channel Architecture (`/ws/partner`)

```
+----------------------------------------------------------------------------------------------------+
| WebSocket Handshake & Authentication Flow                                                          |
+----------------------------------------------------------------------------------------------------+
| 1. Client connects to ws://HOST:8002/ws/partner?token=<JWT_TOKEN>                                  |
| 2. HTTP Server intercepts connection upgrade event.                                                |
| 3. Verifies Bearer JWT signature against JWT_SECRET and checks Redis token blacklist.               |
| 4. On successful handshake: socket is added to active connection set: Map<partnerId, Set<ws>>.    |
| 5. Client receives immediate SYSTEM_ALERT handshake confirmation.                                  |
+----------------------------------------------------------------------------------------------------+
| Real-Time Event Dispatch Matrix:                                                                   |
|   - ORDER_OFFER: High-priority push when a new order matches partner's 2.5km concentric ring.       |
|   - ORDER_ASSIGNED: Push confirming partner won the atomic acceptance lock.                        |
|   - ORDER_CANCELLED: Notification if customer times out or cancels.                                 |
|   - WALLET_CREDITED: Real-time earnings ding when delivery OTP is validated.                       |
|   - SOS_ACKNOWLEDGED: Real-time confirmation that emergency SOS was received by dispatchers.       |
+----------------------------------------------------------------------------------------------------+
```

---

## 6. Double-Entry Virtual Wallet & Cash-In-Hand Ledger Architecture

```mermaid
flowchart LR
    subgraph OfflineTrip["Offline COD Delivery"]
        PhysicalCash["Physical Cash Collected<br/>(₹300)"]
        PendingHold["Pending Cash Hold<br/>(Partner's Pocket)"]
        PhysicalCash --> PendingHold
    end

    subgraph OnlineEarnings["Digital Earnings"]
        BaseFee["Base Delivery Fee (₹15)"]
        TierMultiplier["Tier Bonus (Silver +₹3, Gold +₹7)"]
        VirtualBalance["Virtual Balance Ledger"]
        BaseFee --> VirtualBalance
        TierMultiplier --> VirtualBalance
    end

    subgraph Settlement["Net Settlement & Reconciliation"]
        NetWithdrawable["Net Withdrawable Balance =<br/>max(0, VirtualBalance - PendingCashHold)"]
        PendingHold --> NetWithdrawable
        VirtualBalance --> NetWithdrawable
        CampusKiosk["Campus Drop Kiosk"]
        PendingHold -.->|Physical Cash Deposit| CampusKiosk
        CampusKiosk -.->|Reconciled via /reconcile-cash| PendingHold
        NetWithdrawable -->|Withdrawal via /withdraw| UPITransfer["UPI / Bank Payout Transfer"]
    end
```
