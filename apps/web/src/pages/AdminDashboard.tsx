import { formatPaiseToInr, type AuthUser } from '@bus-booking/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest, getAccessToken, setAccessToken } from '../api';

interface AdminPayoutItem {
  id: string;
  operatorId: string;
  operatorName: string;
  periodStart: string;
  periodEnd: string;
  grossPaise: number;
  refundsPaise: number;
  commissionPaise: number;
  gatewayFeePaise: number;
  carryForwardInPaise: number;
  netPaise: number;
  status: string;
  bankReference: string | null;
  failureReason: string | null;
}

interface ReconReport {
  totalPaymentsChecked: number;
  mismatchCount: number;
}

export function AdminDashboard() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [payouts, setPayouts] = useState<AdminPayoutItem[]>([]);
  const [recon, setRecon] = useState<ReconReport | null>(null);
  const [bankRefInput, setBankRefInput] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const [payRes, recRes] = await Promise.all([
      apiRequest<{ items: AdminPayoutItem[] }>('/admin/payouts?limit=50'),
      apiRequest<ReconReport>('/admin/reconciliation?limit=50'),
    ]);
    setPayouts(payRes.items);
    setRecon(recRes);
  }, []);

  useEffect(() => {
    if (getAccessToken()) {
      void apiRequest<{ user: AuthUser }>('/auth/me')
        .then((res) => {
          if (res.user.role === 'super_admin') {
            setUser(res.user);
            return loadData();
          }
          return undefined;
        })
        .catch(() => setUser(null));
    }
  }, [loadData]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ accessToken: string; user: AuthUser }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ phone, password }),
      });
      if (res.user.role !== 'super_admin') {
        setError('Super admin role required.');
        return;
      }
      setAccessToken(res.accessToken);
      setUser(res.user);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    }
  }

  async function downloadCsv(payoutId: string) {
    const token = getAccessToken();
    const res = await fetch(`/admin/payouts/${payoutId}/statement.csv`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      setError(`CSV download failed (${res.status})`);
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `payout-${payoutId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (!user) {
    return (
      <section className="card">
        <h2>Super Admin Portal Login</h2>
        {error && <div className="alert alert-error">{error}</div>}
        <form onSubmit={(e) => void handleLogin(e)}>
          <div className="form-grid">
            <label>
              Admin Phone
              <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required />
            </label>
            <label>
              Password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </label>
          </div>
          <button className="btn" type="submit">
            Sign In
          </button>
        </form>
      </section>
    );
  }

  return (
    <section>
      <div className="card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.5rem',
            alignItems: 'center',
          }}
        >
          <div>
            <strong>Super Admin — Payouts & Reconciliation</strong>
            {recon && (
              <div className="muted">
                Reconciliation checked: {recon.totalPaymentsChecked} payments | Mismatches:{' '}
                <strong>{recon.mismatchCount}</strong>
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setError(null);
              setNotice(null);
              void apiRequest<{ createdCount: number }>('/admin/payouts/generate', {
                method: 'POST',
                body: JSON.stringify({}),
              })
                .then(async (res) => {
                  setNotice(`Generated ${res.createdCount} payout draft(s).`);
                  await loadData();
                })
                .catch((err: Error) => setError(err.message));
            }}
          >
            Generate Payout Drafts
          </button>
        </div>
        {error && <div className="alert alert-error">{error}</div>}
        {notice && <div className="alert alert-success">{notice}</div>}
      </div>

      <div className="card">
        <h3>Payout Queue ({payouts.length})</h3>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Operator</th>
                <th>Period</th>
                <th>Gross</th>
                <th>Refunds</th>
                <th>Commission</th>
                <th>Gateway Fee</th>
                <th>Net</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {payouts.map((p) => (
                <tr key={p.id}>
                  <td>{p.operatorName}</td>
                  <td>
                    {p.periodStart} → {p.periodEnd}
                  </td>
                  <td>{formatPaiseToInr(p.grossPaise)}</td>
                  <td>-{formatPaiseToInr(p.refundsPaise)}</td>
                  <td>-{formatPaiseToInr(p.commissionPaise)}</td>
                  <td>-{formatPaiseToInr(p.gatewayFeePaise)}</td>
                  <td>
                    <strong>{formatPaiseToInr(p.netPaise)}</strong>
                  </td>
                  <td>
                    {p.status}
                    {p.bankReference ? ` (${p.bankReference})` : ''}
                  </td>
                  <td style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                    {p.status === 'draft' && p.netPaise > 0 && (
                      <button
                        type="button"
                        className="btn btn-small"
                        onClick={() => {
                          setError(null);
                          void apiRequest(`/admin/payouts/${p.id}/approve`, {
                            method: 'POST',
                            body: JSON.stringify({}),
                          })
                            .then(() => loadData())
                            .catch((err: Error) => setError(err.message));
                        }}
                      >
                        Approve
                      </button>
                    )}
                    {p.status === 'approved' && (
                      <>
                        <input
                          placeholder="UTR / Bank Ref"
                          value={bankRefInput[p.id] ?? ''}
                          onChange={(e) =>
                            setBankRefInput({ ...bankRefInput, [p.id]: e.target.value })
                          }
                          style={{ width: '110px' }}
                        />
                        <button
                          type="button"
                          className="btn btn-small"
                          onClick={() => {
                            setError(null);
                            void apiRequest(`/admin/payouts/${p.id}/mark-paid`, {
                              method: 'POST',
                              body: JSON.stringify({ bankReference: bankRefInput[p.id] ?? '' }),
                            })
                              .then(() => loadData())
                              .catch((err: Error) => setError(err.message));
                          }}
                        >
                          Mark Paid
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      onClick={() => void downloadCsv(p.id)}
                    >
                      CSV
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
