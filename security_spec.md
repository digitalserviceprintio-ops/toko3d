# Virtual Store 3D — Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict RBAC**: Every authenticated user has a profile at `/users/{uid}` with `role` ∈ `{owner, kasir}`. A cashier cannot escalate their own role to `owner`, cannot modify `store_settings`, `chart_of_accounts`, `suppliers`, `categories`, or approve sensitive requests.
2. **Owner Bootstrap & Verified Email**: All write operations require `request.auth != null && request.auth.token.email_verified == true`. The verified runtime owner email (`digitalserviceprint.io@gmail.com`) is bootstrapped as `owner`; other users are provisioned strictly as `kasir` unless promoted by an `owner`.
3. **PII Isolation**: `/users/{uid}` is readable only by the matching user (`request.auth.uid == uid`) or an `owner`.
4. **Immutable Double-Entry Ledger**: `journal_entries`, `inventory_movements`, `cash_movements`, `audit_logs`, and `store_events` cannot be updated or deleted once created. Corrections use reversal journals.
5. **Balanced Journal Invariant**: Every created `journal_entries` document must satisfy `totalDebit > 0 && totalCredit > 0 && totalDebit == totalCredit` and `lines.size() >= 2 && lines.size() <= 20`.
6. **Non-Negative Financial Quantities**: Product `avgCost >= 0`, `sellPrice >= 0`, `stockQty >= 0`, `total >= 0`, `principalAmount >= 0`, `serviceFee >= 0`.
7. **Shift Integrity**: Cashiers can only create shifts assigned to their own `cashierUid == request.auth.uid`, and can only update their own open shift to `submitted` (not `approved`).
8. **Path ID & Size Guards**: Every single-document operation validates `isValidId(id)` matching `^[a-zA-Z0-9_\-]+$` (<= 128 chars). Every string enforces explicit `.size() <= N`.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated read on `/sales`**: no auth token → denied.
2. **Unverified email write on `/products`**: `email_verified: false` → denied.
3. **Self role-escalation on `/users/{uid}`**: cashier updates own `role` from `"kasir"` to `"owner"` → denied.
4. **Shadow field injection on `/products`**: create product with extra field `isVerified: true` → denied.
5. **Unbalanced journal entry**: `totalDebit: 100000, totalCredit: 90000` → denied.
6. **Hard-delete posted journal entry**: `delete /journal_entries/{id}` even as owner → denied.
7. **Modify posted audit log**: `update /audit_logs/{id}` even as owner → denied.
8. **Cashier approving own void request**: cashier updates `/approvals/{id}` with `status: "approved"` → denied.
9. **Cashier modifying store settings**: cashier updates `/store_settings/default-store` → denied.
10. **ID poisoning attack**: document ID longer than 128 chars or containing spaces/symbols → denied.
11. **PII blanket read**: cashier reads another user's `/users/{otherUid}` profile → denied.
12. **Cashier approving own shift variance**: cashier updates `/shifts/{id}` status to `"approved"` → denied.
