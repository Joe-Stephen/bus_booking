export function LegalPage({ kind }: { kind: 'terms' | 'privacy' | 'refund-policy' }) {
  if (kind === 'privacy') {
    return (
      <section className="card">
        <h2>Privacy Policy (Draft)</h2>
        <div className="alert alert-error" role="status">
          <strong>TODO(human):</strong> Draft template only — review and finalize with legal counsel
          before public launch.
        </div>
        <ul>
          <li>
            <strong>Data collected:</strong> Mobile phone number (for OTP login &amp; ticket
            delivery), passenger name, trip booking history, and optional Web Push / email
            notification preferences. Drivers share GPS telemetry strictly during active trips.
          </li>
          <li>
            <strong>Payment data:</strong> Card, UPI, and netbanking credentials are processed
            exclusively by Razorpay; this platform never stores card numbers, CVVs, or UPI PINs.
          </li>
          <li>
            <strong>Retention &amp; deletion:</strong> Raw driver location trail samples purge
            automatically after the configured retention window (default 30 days). Financial ledger
            rows are retained per Indian accounting/tax law (<code>TODO(human)</code>: confirm exact
            statutory years).
          </li>
        </ul>
      </section>
    );
  }

  if (kind === 'refund-policy') {
    return (
      <section className="card">
        <h2>Cancellation &amp; Refund Policy (Draft)</h2>
        <div className="alert alert-error" role="status">
          <strong>TODO(human):</strong> Draft template only — confirm exact operator SLA,
          convenience-fee refundability, and GST reversal rules before launch.
        </div>
        <ul>
          <li>
            <strong>Operator-defined tiers:</strong> Each operator sets time-before-departure refund
            slabs shown before checkout; the active slab snapshot is locked onto your ticket at the
            time of booking.
          </li>
          <li>
            <strong>Operator cancellations:</strong> Trips cancelled by an operator issue a 100%
            refund to the original Razorpay payment method automatically.
          </li>
          <li>
            <strong>Settlement timeline:</strong> Refunds are submitted immediately via Razorpay and
            typically reflect within 5–7 business days depending on the issuing bank/UPI app.
          </li>
        </ul>
      </section>
    );
  }

  return (
    <section className="card">
      <h2>Terms of Service (Draft)</h2>
      <div className="alert alert-error" role="status">
        <strong>TODO(human):</strong> Draft template only — confirm entity legal name, jurisdiction,
        grievance officer contact, and operator marketplace liability clauses before launch.
      </div>
      <ul>
        <li>
          <strong>Platform role:</strong> Provides online seat reservation, live GPS tracking, and
          payment collection on behalf of independent local private bus operators.
        </li>
        <li>
          <strong>Boarding &amp; tickets:</strong> Valid booking confirmation / QR pass (
          <code>/t/:token</code>) is required at boarding. Seat allocation is open/unreserved unless
          explicitly noted by the conductor.
        </li>
        <li>
          <strong>Disputes &amp; jurisdiction:</strong> <code>TODO(human)</code> Insert registered
          Indian business entity, support email/phone, Grievance Officer details, and governing law.
        </li>
      </ul>
    </section>
  );
}
