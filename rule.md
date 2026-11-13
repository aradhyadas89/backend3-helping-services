# Helping Services Partner Sub-Backend — Business Rules (`rule.md`)

This document defines the operational rules, cryptographic handshake policies, fairness constraints, KYC compliance, telemetry logging, and ledger settlement rules governing **`backend3-helping-services`** (Partner Sub-Backend, Port 8002).

---

## 1. Multi-Side Ecosystem & Role Authorization Rules

### Rule 1.1: Partner Role Isolation
- All operational routes mounted under `/api/v1/partner/*` require JWT Bearer authentication where the token payload contains `role: 'partner'`.
- Access attempts by non-partner identities must immediately return `403 Forbidden`.
- Admin-specific endpoints under `/api/v1/admin/*` require `role: 'admin'`.

### Rule 1.2: Account Block & Suspension Guard
- If a partner record in the database has `isBlocked: true` (due to low reputation score, unexcused delays, or administrative suspension), all protected endpoints must reject requests with `403 Forbidden` (`Partner account has been suspended or blocked by operations`).
- If an account has `isDeleted: true` (partner opted for account deletion), login and protected calls must reject with `403 Forbidden` (`Account has been deleted`).

---

## 2. Partner Onboarding, KYC & Identity Management Rules

### Rule 2.1: Comprehensive KYC Field & Document Requirements
Every applicant delivery partner must complete an exhaustive onboarding form comprising:
1. **Personal Identity**:
   - `name`: Real legal name ($\ge 2$ characters).
   - `gender`: Strictly validated as `'male' | 'female' | 'other'`.
   - `phoneNumber`: 10-digit Indian mobile phone number.
   - `address`: Residential or campus hostel address.
   - `collegeName`: Name of the campus college/institution.
2. **Tax & Government Identifiers**:
   - `aadharNumber`: Exactly 12-digit Indian Aadhaar number.
   - `panCardNumber`: Valid 10-character alphanumeric Indian PAN card (`^[A-Z]{5}[0-9]{4}[A-Z]{1}$`).
3. **Mandatory Document Uploads**:
   - `aadharCardPhoto`: Aadhaar document photo.
   - `panCardPhoto`: PAN card document photo.
   - `liveCapturePhoto`: Live selfie capture photograph verifying identity and liveness.

### Rule 2.2: Email Verification OTP Prior to Submission
- Applicants must verify their registered `email` using a 6-digit numeric OTP before KYC finalization.
- Generated OTP has a 10-minute expiry window. Exceeding 5 incorrect attempts permanently invalidates the token.

### Rule 2.3: Cloud Drive Storage & Operations Sheet Synchronization
- Ingested document photos (`aadharCardPhoto`, `panCardPhoto`, `liveCapturePhoto`) are uploaded to Google Drive folder structures, producing permanent URL references.
- All KYC fields, photo links, and timestamped metadata are appended to the operations Google Sheet for administrative audit and surfaced to the Admin Management Panel.

### Rule 2.4: Post-KYC State & Applicant Notification
- Upon submission, the partner record enters `approvalStatus: 'pending'` and `kycStatus: 'submitted'`.
- The partner application displays a "Thank you for joining us" prompt instructing them to await administrative review.
- An automated transactional email is dispatched thanking the applicant and advising them that their unique 6-digit Partner ID and temporary password will arrive upon approval.

### Rule 2.5: Administrative Approval & 6-Digit Partner ID Generation
- Administrators inspect submitted applications, document photos, and identity details via `/api/v1/admin/partners/pending`.
- **Upon Approval (`POST /api/v1/admin/partners/:partnerId/approve`)**:
  - The system auto-generates a unique 6-digit Partner ID starting with `P` followed by 5 digits (e.g., `P10001`, `P10002`).
  - Generates a cryptographically strong initial password (8 characters alphanumeric).
  - Updates partner state to `approvalStatus: 'approved'` and `kycStatus: 'approved'`.
  - Dispatches an official Welcome Email containing the 6-digit Partner ID and initial password, with instructions to update their password upon first login.
  - Updates the Google Sheet partner status column to `APPROVED`.

### Rule 2.6: Administrative Rejection Protocol
- **Upon Rejection (`POST /api/v1/admin/partners/:partnerId/reject`)**:
  - Requires an administrative rejection reason (e.g., blurred document, mismatching name).
  - Updates partner status to `approvalStatus: 'rejected'` and `kycStatus: 'rejected'`.
  - Dispatches a compassionate notification email: *"Sorry, better luck next time"*, clearly listing the rejection reason.
  - Updates the Google Sheet record to `REJECTED`.

### Rule 2.7: Credential Authentication & Password Lifecycle
1. **Partner Login (`POST /api/v1/auth/login`)**:
   - Supports login via either the 6-digit Partner ID (`Pxxxxx`) or registered email + password.
   - Rejects unapproved, rejected, or deleted partner profiles.
2. **Forgot Password via Email OTP (`/auth/forgot-password/request-otp` & `/auth/forgot-password/reset`)**:
   - Generates a 6-digit numeric OTP sent to the partner's registered email.
   - Upon verification with the new password, hashes the credential using bcrypt ($\ge 10$ rounds) and clears the OTP.
3. **In-App Password Change (`PATCH /api/v1/auth/change-password`)**:
   - Requires verification of the existing password before saving the new password.
4. **Account Soft Deletion (`DELETE /api/v1/auth/account`)**:
   - Allows partners to delete their account. Marks `isDeleted: true`, `isOnline: false`, clears session tokens, and logs out the partner safely.

---

## 3. App Open, Duty & Telemetry Monitoring Rules

### Rule 3.1: App Open Telemetry Logging
- Whenever the partner opens or backgrounds the mobile application, an app event is dispatched (`POST /api/v1/partner/app-event`).
- The system captures:
  - `eventType`: `'app_open'` or `'app_background'`.
  - `isOnline`: Whether the partner's duty status is online or offline when opening the app.
  - `batteryPercentage`: Real-time device battery charge ($0 - 100\%$).
  - `isCharging`: Boolean indicator of whether the device is currently plugged into power.
  - `coordinates`: Real-time background GPS latitude/longitude.
  - `appOpenTime`: Timestamp of opening for dwell time and duty readiness analysis.

### Rule 3.2: GPS Mandate for Duty Activation
- A partner **CANNOT** switch to `isOnline: true` or start a shift without submitting valid current GPS coordinates (`latitude` between -90 and 90, `longitude` between -180 and 180).

### Rule 3.3: Active Order Shift Lockout
- A partner **CANNOT** end a shift (`POST /api/v1/partner/shift/end`) or take a break (`POST /api/v1/partner/shift/break`) while an order is actively assigned to them (`partner.activeOrderId != null`).
- Violations must be rejected with `400 Bad Request`.

### Rule 3.4: Break Mode Continuity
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

## 7. Virtual Wallet, Activation, Earnings & Withdrawal Rules

### Rule 7.1: First-Time Wallet Activation Requirement
- When a partner logs in for the first time, their wallet balance is inactive (`isActivated: false`, `activationStatus: 'pending'`).
- The balance is visible as an incentive preview, but cannot be withdrawn until activated.
- Activation requires submitting valid payout details:
  - Either **UPI ID** (e.g., `partner@okhdfcbank`).
  - Or **Bank Account** (Account Number, IFSC Code, Account Holder Name, Bank Name).
- Payout details are synced to the Google Sheet and submitted to the Admin Panel. Upon submission, the wallet is activated (`isActivated: true`, `activationStatus: 'activated'`).

### Rule 7.2: Independent Tracking of Online vs Offline Earnings
- The wallet tracks:
  1. `onlineEarnings`: Cumulative delivery earnings originating from online prepaid trips.
  2. `offlineEarnings`: Cumulative delivery earnings originating from offline cash-on-delivery trips.
  3. `combinedTotalEarnings`: Exactly equals $\text{onlineEarnings} + \text{offlineEarnings}$.
- Both figures are exposed separately in the wallet API for transparency.

### Rule 7.3: Minimum Withdrawal Threshold (₹100.00)
- The minimum payout withdrawal amount is strictly **₹100.00** (`MIN_WITHDRAWAL_INR = 100`).
- Withdrawal requests below ₹100 are rejected with `400 Bad Request`.

### Rule 7.4: Two-Stage Payout Escrow & Admin Approval
1. **Withdrawal Request (`POST /api/v1/partner/wallet/withdraw`)**:
   - Validates that withdrawable balance $\ge \text{amount}$.
   - Immediately deducts the requested amount from `virtualBalance` and moves it to `pendingWithdrawal`.
   - Creates a pending ledger transaction (`status: 'pending'`, category: `'payout_withdrawal'`).
   - Syncs the withdrawal request to the Google Sheet and Admin Panel.
2. **Admin Settlement (`POST /api/v1/admin/payouts/:transactionId/approve`)**:
   - Deducts the amount from `pendingWithdrawal`.
   - Transitions transaction status to `completed`.
   - Dispatches a payout confirmation email to the partner.
3. **Admin Rejection (`POST /api/v1/admin/payouts/:transactionId/reject`)**:
   - Reverses the deducted amount: adds it back to `virtualBalance` and removes it from `pendingWithdrawal`.
   - Records a `'payout_refund'` ledger transaction.

---

## 8. Emergency SOS Protocol Rules

### Rule 8.1: Immediate Critical Escalation
- Triggering an emergency SOS (`POST /api/v1/partner/sos`) generates a `CRITICAL` severity `PartnerIssue` ticket with high-precision GPS coordinates.
- Sends an instant acknowledgement over WebSocket (`SOS_ACKNOWLEDGED`) and forwards an escalation alert to the Telemetry Sub-Backend and designated emergency contacts.

---

## 9. 2 Interconnected Databases Governance & Referential Integrity Rules

### Rule 9.1: Multi-Connection Domain Isolation
- **Database 1 (Core Platform DB - `helping_services_core`)**: Owns `User` and `Product`. High read throughput for catalog search and customer verification.
- **Database 2 (Partner Fleet DB - `helping_services_partner`)**: Owns `Partner`, `Order`, `PartnerWallet`, `PartnerShift`, `PartnerIssue`, `PartnerTelemetry`. High write throughput for GPS coordinates, battery stats, and order mutexes.
- Write operations must never perform cross-database transactions; state transitions must be isolated within their dedicated collection.

### Rule 9.2: Cross-Database Referential Integrity
- An `Order` in Database 2 references `userId` and `items[].productId` from Database 1.
- The `CrossDatabaseBridgeService` performs non-blocking concurrent queries across both connection pools to hydrate rich trip context (e.g. campus hub pickup coordinates) without locking catalog tables.

### Rule 9.3: High-Availability & Development Fallback
- If a secondary cluster connection cannot be established or in single-node local environments, the connection manager gracefully pools both logical entities on the primary connection without throwing unhandled exceptions.

