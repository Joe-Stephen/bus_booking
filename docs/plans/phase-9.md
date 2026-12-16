# Phase 9 Plan — Operator Payouts & Reconciliation

## Formula (Pre-Tax Integer Paise)

For each active operator and closed payout period `[periodStart, periodEnd]` (calendar dates in `Asia/Kolkata`):

- **Gross revenue (`grossPaise`):** Sum of `booking_revenue` ledger entries for completed trips (`trips.status = 'completed' AND trips.service_date <= periodEnd`) or cancelled trips in the period, not yet linked in `payout_ledger_links`.
- **Refunds (`refundsPaise`):** Negated sum of unlinked `refund` ledger entries (`trips.status IN ('completed', 'cancelled')`, including post-payout refunds from prior periods).
- **Platform commission (`commissionPaise`):** Negated sum of unlinked `platform_commission` entries (configured `commission_bps`, default `1000` = 10%, minus proportional reversals on cancelled bookings — see `TODO(human)`).
- **Gateway fees (`gatewayFeePaise`):** Negated sum of unlinked `gateway_fee` and `refund_fee_adjustment` entries (non-zero only when `gateway_fee_bearer = 'operator'`; `0` when `'platform'` or `'customer'`).
- **Carry-forward (`carryForwardInPaise`):** Sum of absorbed negative `net_paise` from prior unabsorbed drafts (`carry_forward_to_payout_id IS NULL AND net_paise < 0`).
- **Net payable (`netPaise`):**

```text
netPaise = grossPaise - refundsPaise - commissionPaise - gatewayFeePaise - carryForwardInPaise
```

When `netPaise < 0`, the draft cannot be approved/paid out and carries forward automatically to the next period. Marking a payout `paid` inserts an append-only `payout` debit entry in `ledger_entries`. `payout_ledger_links (ledger_entry_id UNIQUE)` prevents double payout while keeping `ledger_entries` immutable.

## Explicit `TODO(human)` Items (No Tax Assumptions Made)

1. GST (e.g., 5% passenger bus service vs AC/non-AC exemptions, 18% GST on `platform_commission` / SaaS fee, SAC codes) and Section 194O TDS / TCS withholding on operator payouts.
2. Whether `platform_commission` should be retained on cancellations or reversed proportionally as currently implemented.
3. Bank payout execution mode (semi-manual NEFT/IMPS reference initially vs RazorpayX API automation).
