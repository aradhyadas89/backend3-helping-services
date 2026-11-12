# Helping Services Partner Sub-Backend — Business Rules (`rule.md`)

This document defines the operational rules, cryptographic handshake policies, fairness constraints, and ledger settlement rules governing **`backend3-helping-services`**.

---

## 1. Multi-Side Ecosystem & Role Authorization Rules

### Rule 1.1: Partner Role Isolation
- All operational routes mounted under `/api/v1/partner/*` require JWT Bearer authentication where the token payload contains `role: 'partner'`.
- Access attempts by non-partner identities must immediately return `403 Forbidden`.

### Rule 1.2: Account Block & Suspension Guard
- If a partner record in the database has `isBlocked: true` (due to low reputation score, unexcused delays, or administrative suspension), all protected endpoints must reject requests with `403 Forbidden` (`Partner account has been suspended or blocked by operations`).

---

## 2. Partner Onboarding & Passwordless Authentication Rules

### Rule 2.1: Campus KYC & Vehicle Classification
- Every delivery partner must register with:
  - `name`: Real legal name ($\ge 2$ characters).
  - `email`: Valid institutional or personal email address (unique, lowercase).
  - `phone`: 10-digit Indian mobile number.
  - `transportMode`: Strictly validated as `'cycle'` or `'walk'`.
  - `collegeRollNumber` & `department`: Campus academic identity tracking.
  - `emergencyContactName` & `emergencyContactPhone`: Safety requirements for SOS dispatch.

### Rule 2.2: Passwordless Login via Email OTP
- Login does not store or require passwords.
- Upon submitting registered `email`, a 6-digit numeric OTP is generated with a 10-minute expiry (`OTP_EXPIRES_IN_MINUTES = 10`).
- Max OTP verification attempts: 5. Exceeding attempts invalidates the OTP session.
- Successful verification issues a JWT token with a 7-day expiry (`JWT_EXPIRES_IN = '7d'`).

### Rule 2.3: Session Invalidation & Token Blacklist
- When a partner logs out (`POST /api/v1/auth/logout`), the JWT is blacklisted in Redis (with in-memory fallback) for the remainder of its 7-day TTL.
- Blacklisted tokens are rejected with `401 Unauthorized`.

---

## 3. Shift & Duty Roster Rules

### Rule 3.1: GPS Mandate for Duty Activation
- A partner **CANNOT** switch to `isOnline: true` or start a shift without submitting valid current GPS coordinates (`latitude` between -90 and 90, `longitude` between -180 and 180).

### Rule 3.2: Active Order Shift Lockout
- A partner **CANNOT** end a shift (`POST /api/v1/partner/shift/end`) or take a break (`POST /api/v1/partner/shift/break`) while an order is actively assigned to them (`partner.activeOrderId != null`).
- Violations must be rejected with `400 Bad Request`.

### Rule 3.3: Break Mode Continuity
- A partner may pause active duty by starting a break. During break mode:
  - `partner.isOnline` is temporarily set to `false` so the order dispatch engine does not assign new orders.
  - The shift record remains active (`status: 'break'`).
  - Resuming from break transitions `partner.isOnline` back to `true` and records the break interval without fragmenting daily duty shift statistics.

---

## 4. Atomic Order Acceptance & Dispatch Rules

### Rule 4.1: Single Winner Distributed Mutex Lock
- When an order offer is accepted (`POST /api/v1/partner/orders/:orderId/accept`), the system acquires a distributed mutex lock on `lock:order:${orderId}` with a 15-second TTL.
- If another partner has already acquired the lock or the order is no longer in `SEARCHING_PARTNER` state, the request is immediately rejected with `409 Conflict`.

### Rule 4.2: Single Active Order Constraint
- A partner can hold at most **one active order** at any given moment. Any attempt to accept an additional order while `activeOrderId` is populated must be rejected with `409 Conflict`.

### Rule 4.3: 1-Minute Payment Selection Window
- Upon partner acceptance, the order transitions to `PAYMENT_PENDING` and a 60-second countdown timer starts (`paymentSelectionExpiresAt = now + 60s`).
- If the customer fails to select payment mode (Online or Offline) within 60 seconds, the order is cancelled with `CANCELLED_PAYMENT_TIMEOUT` and the partner is released.

---

## 5. 5:1 Online-to-Offline Payment Fairness & Cash Hold Rules

### Rule 5.1: 5:1 Online-to-Offline Ratio Requirement
- To prevent cash hoarding and financial exposure, partners are granted offline (Cash-on-Delivery) order eligibility in a strict **5:1 ratio**:
  $$\text{Allowed Offline Orders} = 1 + \left\lfloor \frac{\text{onlineOrdersCompleted}}{5} \right\rfloor$$
- If a partner's completed offline orders equal or exceed this threshold, they are restricted from accepting offline orders until they complete additional online orders.

### Rule 5.2: Maximum Physical Cash-In-Hand Hold Limit (₹500.0)
- The maximum physical cash a partner may hold in their possession (`pendingCashHold`) is capped at **₹500.00**.
- If a partner's `pendingCashHold >= ₹500.00`, they are strictly blocked from accepting further offline COD orders until the cash is reconciled at a campus deposit kiosk.

---

## 6. Dual-Phase OTP Handshake & Travel Timer Rules

### Rule 6.1: Dual-Phase OTP Handshake
- **Offline COD Order**:
  1. Cash Collection Handshake: Partner must collect physical cash and verify the customer's 6-digit numeric `cashCollectionOtp`.
  2. Final Delivery Handshake: Partner must hand over goods and verify the customer's 6-digit numeric `deliveryOtp`.
- **Online Prepaid Order**:
  - Requires only the final Delivery Handshake (`deliveryOtp`).

### Rule 6.2: One-Time Mercy Extension Policy
- Partners may request **exactly one mercy extension** per fulfillment phase if delayed by traffic or campus security gates.
- The extension grants additional travel time ($300\text{ to }600\text{ seconds}$) based on remaining distance.
- Second attempts in the same phase are rejected with `400 Bad Request` (`One-time mercy extension already utilized`).

### Rule 6.3: Unexcused Delay Penalty
- If a delivery arrives after `deliveryTripExpiresAt` without having requested a mercy extension:
  - The order is marked `deliveryTripPenalized = true`.
  - Partner `unexcusedDelaysCount` increments by 1.
  - Partner `reputationScore` is deducted by 5 points.

---

## 7. Virtual Wallet & Withdrawal Rules

### Rule 7.1: Tier-Multiplied Delivery Earnings
- Delivery earnings are credited to the partner's virtual wallet upon successful delivery OTP verification:
  - **Bronze Tier**: ₹15.00 base pay.
  - **Silver Tier** ($\ge 50$ deliveries, rating $\ge 4.5$): ₹18.00 base pay.
  - **Gold Tier** ($\ge 200$ deliveries, rating $\ge 4.8$): ₹22.00 base pay.

### Rule 7.2: Net Withdrawable Balance
- The net balance eligible for withdrawal is calculated as:
  $$\text{Withdrawable Balance} = \max\big(0, \, \text{virtualBalance} - \text{pendingCashHold}\big)$$
- Physical cash held in-hand acts as a security buffer against virtual earnings.

### Rule 7.3: Minimum Withdrawal Threshold
- Payout withdrawals (`POST /api/v1/partner/wallet/withdraw`) require a minimum amount of **₹50.00** and a valid verified UPI VPA address.

---

## 8. Emergency SOS Protocol Rules

### Rule 8.1: Immediate Critical Escalation
- Triggering an emergency SOS (`POST /api/v1/partner/sos`) generates a `CRITICAL` severity `PartnerIssue` ticket with high-precision GPS coordinates.
- Sends an instant acknowledgement over WebSocket (`SOS_ACKNOWLEDGED`) and forwards an escalation alert to the Telemetry Sub-Backend and designated emergency contacts.
