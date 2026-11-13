# Helping Services Partner Sub-Backend — Algorithmic Specifications (`algorithms.md`)

This document details the mathematical formulations, pseudo-code, state transitions, and computational complexity of the core algorithms powering **`backend3-helping-services`** (Partner Sub-Backend).

---

## Algorithm 1: Atomic Order Acceptance & Distributed Mutex Lock

### 1.1 Objective
Prevent concurrency race conditions when multiple delivery partners within the 2.5 km concentric ring broadcast attempt to claim the same order simultaneously. Ensure that exactly one partner succeeds, while losers fail fast with a non-blocking conflict status.

### 1.2 Mathematical Formulation
Let $\mathcal{P} = \{p_1, p_2, \dots, p_k\}$ denote $k$ candidate partners attempting to accept order $O$ at timestamp $t_0$.
Let $\mathcal{L}(O)$ represent the distributed mutex lock variable stored in the shared Redis key `lock:order:${O.id}`.

The acquisition primitive $\alpha(p_i, O)$ is defined using atomic `SETNX`:

$$\alpha(p_i, O) = 
\begin{cases}
1, & \text{if } \mathcal{L}(O) = \varnothing \implies \mathcal{L}(O) \leftarrow (p_i, \, \tau_{\text{ttl}}) \\
0, & \text{if } \mathcal{L}(O) \neq \varnothing
\end{cases}$$

Where lock TTL $\tau_{\text{ttl}} = 15 \text{ seconds}$.

$$\sum_{i=1}^k \alpha(p_i, O) = 1 \quad \text{(Guaranteed single winner)}$$

Upon acquiring $\alpha(p_i, O) = 1$:
1. Read current database state:
   $$\text{Check: } O.\text{status} = \text{'SEARCHING\_PARTNER'} \land O.\text{assignedPartnerId} = \varnothing \land p_i.\text{activeOrderId} = \varnothing$$
2. Transition order state atomically:
   $$O.\text{assignedPartnerId} \leftarrow p_i.\text{partnerId}$$
   $$O.\text{status} \leftarrow \text{'PAYMENT\_PENDING'}$$
   $$O.\text{paymentSelectionExpiresAt} \leftarrow t_0 + 60\text{ seconds}$$
   $$p_i.\text{activeOrderId} \leftarrow O.\text{orderId}$$
3. Release lock: $\mathcal{L}(O) \leftarrow \varnothing$.

### 1.3 Pseudo-Code
```python
def accept_order_atomic(partner_id, order_id, coords):
    lock_key = f"lock:order:{order_id}"
    acquired = redis.set(lock_key, partner_id, nx=True, ex=15)
    
    if not acquired:
        raise ConflictException("Order acceptance in progress by another partner.")

    try:
        partner = db.partners.find_one({"partnerId": partner_id})
        if partner.activeOrderId:
            raise ConflictException("Partner already has an ongoing active order.")

        order = db.orders.find_one({"orderId": order_id})
        if order.status != "SEARCHING_PARTNER" or order.assignedPartnerId is not None:
            raise ConflictException("Order is no longer available.")

        # Update Order and Partner state atomically
        now = current_time()
        db.orders.update_one(
            {"orderId": order_id},
            {"$set": {
                "assignedPartnerId": partner_id,
                "status": "PAYMENT_PENDING",
                "paymentSelectionExpiresAt": now + 60,
                "partnerAcceptedAt": now
            }}
        )
        db.partners.update_one(
            {"partnerId": partner_id},
            {"$set": {"activeOrderId": order_id, "lastLocation": coords}}
        )
        return order
    finally:
        redis.delete(lock_key)
```

### 1.4 Complexity Analysis
- **Time Complexity**: $\mathcal{O}(1)$ for Redis lock acquisition and atomic DB index write.
- **Space Complexity**: $\mathcal{O}(1)$ per active order lock.

---

## Algorithm 2: 5:1 Online-to-Offline Partner Payment Fairness Balancer

### 2.1 Objective
Mitigate cash leakage, driver theft, and cash collection hoarding by balancing physical cash orders against verified digital prepaid orders.

### 2.2 Mathematical Formulation
Let:
- $N_{\text{online}}$ = total online prepaid orders completed by the partner.
- $N_{\text{offline}}$ = total offline cash-on-delivery orders completed by the partner.
- $C_{\text{pending}}$ = current physical cash held in the partner's possession (in ₹).
- $C_{\text{max}} = ₹500.00$ = maximum allowed cash hold limit.
- $R_{\text{target}} = 5$ = online-to-offline target ratio.

The maximum allowed cumulative offline orders $N_{\text{allowed}}$ is defined as:

$$N_{\text{allowed}} = 1 + \left\lfloor \frac{N_{\text{online}}}{R_{\text{target}}} \right\rfloor$$

#### Eligibility Condition
A partner is eligible to receive an offline (cash) delivery offer if and only if both conditions are satisfied:

$$\mathbb{E}_{\text{offline}} = \left( N_{\text{offline}} < N_{\text{allowed}} \right) \;\land\; \left( C_{\text{pending}} < C_{\text{max}} \right)$$

If $\mathbb{E}_{\text{offline}} = \text{False}$, the order dispatch engine suppresses offline orders from the partner's incoming feed.

### 2.3 Pseudo-Code
```python
def check_offline_ratio_eligibility(partner_id):
    partner = db.partners.find_one({"partnerId": partner_id})
    wallet = db.wallets.find_one({"partnerId": partner_id})
    
    online = partner.onlineOrdersCompleted or 0
    offline = partner.offlineOrdersCompleted or 0
    pending_cash = wallet.pendingCashHold or 0.0

    allowed_offline = 1 + math.floor(online / 5)
    cash_limit_exceeded = pending_cash >= 500.0
    
    eligible = (offline < allowed_offline) and (not cash_limit_exceeded)
    
    return {
        "eligibleForOffline": eligible,
        "online": online,
        "offline": offline,
        "allowedOffline": allowed_offline,
        "pendingCash": pending_cash,
        "cashLimitExceeded": cash_limit_exceeded
    }
```

---

## Algorithm 3: Mode-Specific Travel ETA (Cycle 15 km/h vs Walk 4.5 km/h) & Travel Timer Engine

### 3.1 Objective
Dynamically calculate fair delivery deadlines and ETAs based on the delivery partner's transport mode (`cycle` vs `walk`), great-circle distance, and campus friction factors.

### 3.2 Mathematical Formulation
Let $d$ denote the great-circle Haversine distance in meters between origin $P_1$ and destination $P_2$.
Velocity $v$ is determined by transport mode:

$$v(\text{mode}) = 
\begin{cases}
15 \text{ km/h} \approx 4.167 \text{ m/s}, & \text{if mode} = \text{'cycle'} \\
4.5 \text{ km/h} = 1.250 \text{ m/s}, & \text{if mode} = \text{'walk'}
\end{cases}$$

The base estimated transit time in seconds $T_{\text{transit}}$ is:

$$T_{\text{transit}}(d, \text{mode}) = \left\lceil \frac{d}{v(\text{mode})} \right\rceil + T_{\text{buffer}}$$

Where $T_{\text{buffer}} = 60 \text{ seconds}$ accounts for campus security gates, parking, and building stairs.

#### Trip Expiry Deadline
$$t_{\text{expiry}} = t_{\text{dispatch}} + T_{\text{transit}}(d, \text{mode})$$

### 3.3 Complexity Analysis
- **Time Complexity**: $\mathcal{O}(1)$.
- **Space Complexity**: $\mathcal{O}(1)$.

---

## Algorithm 4: One-Time Mercy Extension & Reputation Degradation Matrix

### 4.1 Objective
Provide a controlled safety valve for unexpected delivery delays (e.g. locked campus gates, torrential rain) while penalizing unexcused tardiness.

### 4.2 Mathematical Formulation
Each fulfillment stage (cash collection $S_{\text{cash}}$ or delivery $S_{\text{delivery}}$) maintains a boolean flag $\mu \in \{0, 1\}$ denoting whether a mercy extension has been utilized.

When a partner requests an extension with remaining distance $d_{\text{rem}}$:
$$\text{If } \mu = 1 \implies \text{Reject (400 Bad Request)}$$
$$\text{If } \mu = 0 \implies \Delta t_{\text{mercy}} = \operatorname{clamp}\Big( 300, \, 600, \, \left\lceil \frac{d_{\text{rem}}}{v(\text{mode})} \right\rceil + 30 \Big)$$

$$t_{\text{expiry}} \leftarrow t_{\text{expiry}} + \Delta t_{\text{mercy}}, \quad \mu \leftarrow 1$$

#### Tardiness Evaluation at Arrival ($t_{\text{arrival}}$)
$$\text{Penalized} = (t_{\text{arrival}} > t_{\text{expiry}}) \land (\mu = 0)$$

$$\text{If Penalized} \implies 
\begin{cases}
\text{reputationScore} \leftarrow \max(0, \, \text{reputationScore} - 5) \\
\text{unexcusedDelaysCount} \leftarrow \text{unexcusedDelaysCount} + 1
\end{cases}$$

---

## Algorithm 5: Dual-Phase OTP Cryptographic Handshake

### 5.1 Objective
Authenticate physical transfer of money and goods between customer and delivery partner using zero-trust 6-digit numeric verification tokens.

### 5.2 Handshake Protocol
$$\text{OTP} = \operatorname{random\_int}(100000, 999999)$$
$$t_{\text{otp\_expiry}} = t_{\text{generation}} + 15 \text{ minutes}$$

1. **Cash Collection Handshake**:
   $$\text{Verify: } \operatorname{Hash}(O.\text{cashCollectionOtp}) = \operatorname{Hash}(\text{OTP}_{\text{input}}) \land t \le t_{\text{otp\_expiry}}$$
   On success: $O.\text{isCashCollected} \leftarrow \text{True}$, $O.\text{status} \leftarrow \text{'CASH\_COLLECTED'}$.
2. **Product Delivery Handshake**:
   $$\text{Verify: } \operatorname{Hash}(O.\text{deliveryOtp}) = \operatorname{Hash}(\text{OTP}_{\text{input}}) \land t \le t_{\text{otp\_expiry}}$$
   On success: $O.\text{status} \leftarrow \text{'DELIVERED'}$, releases $p.\text{activeOrderId}$.

---

## Algorithm 6: Dynamic Incentive & Tier Progression Multiplier Algorithm

### 6.1 Objective
Reward high-performing, reliable campus partners with automatic tier promotions and increased delivery pay rates.

### 6.2 Tier Evaluation Function
$$\text{Tier}(N_{\text{lifetime}}, \, \bar{R}, \, S_{\text{rep}}) = 
\begin{cases}
\text{'gold'}, & \text{if } N_{\text{lifetime}} \ge 200 \;\land\; \bar{R} \ge 4.8 \;\land\; S_{\text{rep}} \ge 95 \\
\text{'silver'}, & \text{if } N_{\text{lifetime}} \ge 50 \;\land\; \bar{R} \ge 4.5 \;\land\; S_{\text{rep}} \ge 85 \\
\text{'bronze'}, & \text{otherwise}
\end{cases}$$

#### Earnings Multiplier
$$\text{Earnings}(O, \text{Tier}) = 
\begin{cases}
\max(O.\text{deliveryFee}, \, ₹22.00), & \text{if Tier} = \text{'gold'} \\
\max(O.\text{deliveryFee}, \, ₹18.00), & \text{if Tier} = \text{'silver'} \\
\max(O.\text{deliveryFee}, \, ₹15.00), & \text{if Tier} = \text{'bronze'}
\end{cases}$$

---

## Algorithm 7: Real-Time Haversine Distance & Proximity Filter Engine

### 7.1 Objective
Compute great-circle surface distances between partner GPS $(lat_1, lon_1)$ and order destination $(lat_2, lon_2)$.

### 7.2 Formulation
$$\phi_1 = \text{rad}(lat_1), \quad \phi_2 = \text{rad}(lat_2)$$
$$\Delta\phi = \text{rad}(lat_2 - lat_1), \quad \Delta\lambda = \text{rad}(lon_2 - lon_1)$$

$$a = \sin^2\left(\frac{\Delta\phi}{2}\right) + \cos(\phi_1)\cos(\phi_2)\sin^2\left(\frac{\Delta\lambda}{2}\right)$$
$$c = 2 \cdot \operatorname{atan2}\left(\sqrt{a}, \, \sqrt{1 - a}\right)$$
$$d = R_{\text{Earth}} \cdot c \quad (R_{\text{Earth}} = 6,371,000 \text{ m})$$

Orders with $d > 2500\text{ m}$ are filtered out of the partner's offer list.

---

## Algorithm 8: Partner Shift Duration, Online Hours & Battery Health Aggregator

### 8.1 Objective
Aggregate daily active duty hours, track battery degradation, and maintain shift logs.

### 8.2 Formulation
For completed shifts $s \in \mathcal{S}_{\text{today}}$:
$$H_{\text{online}} = \sum_{s \in \mathcal{S}_{\text{today}}} \frac{s.\text{durationMinutes}}{60}$$

If shift $s$ is currently active:
$$H_{\text{live}} = \frac{t_{\text{now}} - s.\text{startTime}}{60 \times 60 \times 1000}$$

$$\text{Total Hours Today} = H_{\text{online}} + H_{\text{live}}$$

---

## Algorithm 9: Emergency SOS Geolocation Broadcast & Incident Escalation Engine

### 9.1 Objective
Ensure instant, zero-delay notification of accidents, threats, or vehicle breakdowns to operations dispatchers and designated emergency contacts.

### 9.2 Formulation
Upon receiving SOS ping $\Sigma = \{ p_{\text{id}}, \, (lat, lon), \, \text{battery}, \, \text{type} \}$:
1. Create `CRITICAL` issue record in Analytics DB:
   $$\text{IssueId} \leftarrow \text{'SOS-' } + t_{\text{epoch}}$$
2. Broadcast instant WebSocket alert to connected partner socket:
   $$\operatorname{WS\_Send}(p_{\text{id}}, \, \text{'SOS\_ACKNOWLEDGED'})$$
3. Forward HTTP webhook payload to Admin Hub & Telemetry Engine (Port 8001):
   $$\operatorname{POST} \Big( \text{TELEMETRY\_URL} + \text{'/api/v1/internal/alerts/sos'}, \, \Sigma \Big)$$

---

## Algorithm 10: Virtual Wallet Double-Entry Ledger, Escrow Settlement & Cash-In-Hand Reconciliation

### 10.1 Objective
Maintain an immutable audit trail of virtual delivery earnings, split across online and offline orders, and manage physical cash collections with a two-stage withdrawal escrow pipeline and administrative payout settlement.

### 10.2 Mathematical Formulation
The partner wallet maintains four core ledger state variables:
1. $B_{\text{virtual}}$: Available virtual earnings balance.
2. $W_{\text{pending}}$: Pending withdrawal escrow balance.
3. $C_{\text{pending}}$: Physical cash collected during offline cash-on-delivery trips.
4. $E_{\text{online}}, E_{\text{offline}}$: Dual-stream cumulative historical earnings.

#### 1. Delivery Fee Credit Transition
Upon verified delivery OTP handshake:
$$\text{If Order Type is Online (Prepaid)} \implies E_{\text{online}} \leftarrow E_{\text{online}} + \text{Earnings}, \quad \text{Category} = \text{'delivery\_fee\_online'}$$
$$\text{If Order Type is Offline (COD)} \implies E_{\text{offline}} \leftarrow E_{\text{offline}} + \text{Earnings}, \quad \text{Category} = \text{'delivery\_fee\_offline'}$$
$$B_{\text{virtual}} \leftarrow B_{\text{virtual}} + \text{Earnings}$$
$$E_{\text{combined}} \leftarrow E_{\text{online}} + E_{\text{offline}}$$

#### 2. Physical Cash Ingest & Reconciliation
- **Cash Collected from User**:
  $$C_{\text{pending}} \leftarrow C_{\text{pending}} + O.\text{totalAmount}, \quad \text{Ledger} \leftarrow \operatorname{push}(\text{Credit}, \, \text{'cash\_settlement'})$$
- **Cash Deposited at Campus Kiosk**:
  $$C_{\text{pending}} \leftarrow C_{\text{pending}} - D_{\text{amount}}, \quad \text{Ledger} \leftarrow \operatorname{push}(\text{Debit}, \, \text{'cash\_settlement'})$$

#### 3. Two-Stage Withdrawal Escrow Pipeline (Min ₹100)
- **Phase A: Partner Payout Request**:
  $$\text{Pre-conditions: } W \ge 100 \land W \le \max(0, \, B_{\text{virtual}} - C_{\text{pending}}) \land \text{Wallet}.\text{isActivated} = \text{true}$$
  $$B_{\text{virtual}} \leftarrow B_{\text{virtual}} - W$$
  $$W_{\text{pending}} \leftarrow W_{\text{pending}} + W$$
  $$\text{Ledger} \leftarrow \operatorname{push}(\text{Debit}, \, \text{'payout\_withdrawal'}, \, \text{Status: 'pending'})$$
  $$\operatorname{SyncToSheet}(\text{PartnerId}, W, \text{PayoutDetails})$$

- **Phase B1: Admin Approval Settlement**:
  $$W_{\text{pending}} \leftarrow W_{\text{pending}} - W$$
  $$\text{Transaction}.\text{status} \leftarrow \text{'completed'}$$
  $$\operatorname{SendEmail}(\text{Partner}.\text{email}, \, \text{'PAYOUT\_PROCESSED'})$$

- **Phase B2: Admin Rejection Refund**:
  $$B_{\text{virtual}} \leftarrow B_{\text{virtual}} + W$$
  $$W_{\text{pending}} \leftarrow W_{\text{pending}} - W$$
  $$\text{Transaction}.\text{status} \leftarrow \text{'failed'}$$
  $$\text{Ledger} \leftarrow \operatorname{push}(\text{Credit}, \, \text{'payout\_refund'})$$

---

## Algorithm 11: 6-Digit `Pxxxxx` Partner ID Generation & Admin Approval State Machine

### 11.1 Objective
Guarantee deterministic, collision-free generation of human-readable 6-digit Partner IDs (`P` followed by 5 digits, e.g., `P10001`) upon administrative verification of Aadhaar, PAN, and live facial selfie photos.

### 11.2 Mathematical Formulation
Let $\mathcal{I}_{\text{existing}}$ denote the set of all assigned Partner IDs in the database:
$$\mathcal{I}_{\text{existing}} = \{ \operatorname{partnerId} \mid \operatorname{partnerId} \in \text{DB} \}$$

Define the extraction operator $\psi(id)$ for IDs matching regex pattern `/^P\d{5}$/`:
$$\psi(id) = 
\begin{cases}
\operatorname{int}(id[1:]), & \text{if } id \text{ matches } \text{`^P[0-9]{5}\$`} \\
0, & \text{otherwise}
\end{cases}$$

The next sequence number $S_{\text{next}}$ is computed as:
$$S_{\text{next}} = \max\Big( \{10000\} \cup \{ \psi(id) \mid id \in \mathcal{I}_{\text{existing}} \} \Big) + 1$$

$$\operatorname{NextPartnerId} = \text{'P'} + \operatorname{str}(S_{\text{next}})$$

### 11.3 State Machine Transitions
```
                +----------------------------+
                |    POST /register/kyc      |
                +----------------------------+
                              |
                              v
                +----------------------------+
                | approvalStatus: 'pending'  |
                | kycStatus: 'submitted'     |
                | (Wait for Login & ID)      |
                +----------------------------+
                     /                  \
   [Admin Approves] /                    \ [Admin Rejects]
                   v                      v
+----------------------------+  +----------------------------+
| Generate ID: Pxxxxx        |  | approvalStatus: 'rejected' |
| Generate Temp Password     |  | kycStatus: 'rejected'      |
| approvalStatus: 'approved' |  | Email: "Sorry, better      |
| Email: ID & Password       |  | luck for next time"        |
| Sheet: APPROVED            |  | Sheet: REJECTED            |
+----------------------------+  +----------------------------+
```

---

## Algorithm 12: Dual-Stream Earning Breakdown & Asynchronous Wallet Activation Engine

### 12.1 Objective
Encourage newly onboarded delivery partners with a teaser virtual balance preview while enforcing financial KYC compliance (UPI ID or Bank Account validation) prior to withdrawal entitlement.

### 12.2 Activation Logic
Let $\mathcal{W}$ denote the partner wallet document:
$$\mathcal{W}.\text{isActivated} = 
\begin{cases}
\text{true}, & \text{if payoutType} \in \{\text{'upi'}, \text{'bank'}\} \land \text{ValidDetails}(\text{payoutDetails}) \\
\text{false}, & \text{otherwise (initial state)}
\end{cases}$$

When $\mathcal{W}.\text{isActivated} = \text{false}$:
- Wallet balance is readable: $B_{\text{virtual}}$ is displayed on mobile UI as incentive preview.
- Withdrawal gate: $\operatorname{Withdraw}(W) \implies \text{Error: } 400 \text{ ("Wallet must be activated first")}$.

Upon calling `POST /api/v1/partner/wallet/activate`:
1. Validate UPI VPA format (`/^[\w.\-_]{2,256}@[a-zA-Z]{2,64}$/`) or Bank Account (Account number $\ge 9$ digits, IFSC 11 chars).
2. Set $\mathcal{W}.\text{isActivated} \leftarrow \text{true}$, $\mathcal{W}.\text{activationStatus} \leftarrow \text{'activated'}$.
3. Synchronize payout details to the Operations Google Sheet row.
4. Unlock the ₹100+ withdrawal request pipeline.

---

## Algorithm 13: App Open & Background Geolocation Telemetry Engine

### 13.1 Objective
Record device health, power availability, duty state, and background geographical movement whenever the mobile partner client is opened or placed into background execution.

### 13.2 Telemetry Ingestion Model
Let the client telemetry payload at time $t$ be represented as:
$$\mathbf{T}(t) = \big\langle p_{\text{id}}, \, \text{type}, \, \text{isOnline}, \, \beta, \, c_{\text{charging}}, \, (lat, lon), \, t_{\text{open}} \big\rangle$$
Where:
- $\text{type} \in \{\text{'app\_open'}, \text{'app\_background'}\}$.
- $\text{isOnline} \in \{\text{true}, \text{false}\}$: Duty status at time of app launch.
- $\beta \in [0, 100]$: Battery percentage of the mobile device.
- $c_{\text{charging}} \in \{\text{true}, \text{false}\}$: Hardware charging status.
- $(lat, lon) \in [-90, 90] \times [-180, 180]$: WGS-84 coordinates.

### 13.3 Dual-Write Processing Pipeline
1. **Live Partner State Update**:
   $$\text{Partner}.\text{lastAppOpenAt} \leftarrow t_{\text{open}}$$
   $$\text{Partner}.\text{batteryPercentage} \leftarrow \beta$$
   $$\text{Partner}.\text{isCharging} \leftarrow c_{\text{charging}}$$
   $$\text{Partner}.\text{currentLocation} \leftarrow \{ \text{type}: \text{'Point'}, \text{coordinates}: [lon, lat] \}$$
2. **Historical Timeseries Append**:
   $$\operatorname{InsertOne}\big(\text{PartnerTelemetry}, \, \mathbf{T}(t)\big)$$
   Allows operations to analyze dwell time, battery drain rate during peak shifts, and offline open trends.


