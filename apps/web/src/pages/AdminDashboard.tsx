import type { AuthUser } from '@bus-booking/shared';
import { FileSpreadsheet, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest, getAccessToken, setAccessToken } from '../api';
import { formatDateShort, formatInrIndian, formatTime12h, t } from '../i18n';
import {
  AnimatedNumber,
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Modal,
  PhoneField,
  ResponsiveTable,
  SelectField,
  Skeleton,
  Tabs,
  TextField,
  Toast,
  normalizeIndianPhoneDigits,
  toE164IndianPhone,
} from '../ui';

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

interface PayoutStatementDetail {
  payout: AdminPayoutItem & {
    commissionBps: number;
    gatewayFeeBearer: string;
  };
  lineItems: Array<{
    ledgerEntryId: string;
    entryType: string;
    amountPaise: number;
    recordedAt: string;
    ticketCode: string | null;
    passengerName: string | null;
    serviceDate: string | null;
    routeName: string | null;
  }>;
}

interface AdminOperatorItem {
  id: string;
  name: string;
  slug: string;
  status: string;
  commissionBps: number;
  payoutFrequency: string;
  payoutDay: number;
  gatewayFeeBearer: string;
  minFarePaise: number;
  createdAt: string;
}

interface ReconReport {
  totalPaymentsChecked: number;
  mismatchCount: number;
}

interface IntegrityAuditReport {
  clean: boolean;
  issueCount: number;
  checkedAt: string;
  checks: {
    seatsMismatches: Array<{ tripId: string; serviceDate: string }>;
    orphanBookings: Array<{ bookingId: string; reason: string }>;
    unledgeredCapturedPayments: Array<{ paymentId: string }>;
    unledgeredProcessedRefunds: Array<{ refundId: string }>;
    failedWebhooks: Array<{ id: string; eventType: string }>;
  };
}

interface AuditLogItem {
  id: string;
  actorUserId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  meta: Record<string, unknown> | null;
  createdAt: string;
}

type AdminTab = 'payouts' | 'operators' | 'health' | 'audit';

export function AdminDashboard() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [phoneDigits, setPhoneDigits] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<AdminTab>('payouts');

  const [payouts, setPayouts] = useState<AdminPayoutItem[]>([]);
  const [operators, setOperators] = useState<AdminOperatorItem[]>([]);
  const [recon, setRecon] = useState<ReconReport | null>(null);
  const [integrity, setIntegrity] = useState<IntegrityAuditReport | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  const [bankRefInput, setBankRefInput] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Payout statement & confirm dialogs
  const [statementDetail, setStatementDetail] = useState<PayoutStatementDetail | null>(null);
  const [confirmApprove, setConfirmApprove] = useState<AdminPayoutItem | null>(null);
  const [confirmMarkPaid, setConfirmMarkPaid] = useState<AdminPayoutItem | null>(null);
  const [failTarget, setFailTarget] = useState<AdminPayoutItem | null>(null);
  const [failReason, setFailReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  // Create operator form
  const [opName, setOpName] = useState('');
  const [opSlug, setOpSlug] = useState('');
  const [opCommissionPct, setOpCommissionPct] = useState('10');
  const [opMinFareRupees, setOpMinFareRupees] = useState('100');
  const [opFeeBearer, setOpFeeBearer] = useState<'platform' | 'operator'>('platform');
  const [opAdminName, setOpAdminName] = useState('');
  const [opAdminPhoneDigits, setOpAdminPhoneDigits] = useState('');
  const [opAdminPassword, setOpAdminPassword] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [payRes, recRes, opRes, intRes, auditRes] = await Promise.all([
        apiRequest<{ items: AdminPayoutItem[] }>('/admin/payouts?limit=50'),
        apiRequest<ReconReport>('/admin/reconciliation?limit=50'),
        apiRequest<{ items: AdminOperatorItem[] }>('/admin/operators?limit=50'),
        apiRequest<IntegrityAuditReport>('/admin/integrity'),
        apiRequest<{ items: AuditLogItem[] }>('/admin/audit-log?limit=50'),
      ]);
      setPayouts(payRes.items);
      setRecon(recRes);
      setOperators(opRes.items);
      setIntegrity(intRes);
      setAuditLogs(auditRes.items);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (getAccessToken()) {
      void apiRequest<{ user: AuthUser }>('/auth/me')
        .then((res) => {
          if (res.user.role === 'super_admin') {
            setUser(res.user);
            setPhoneDigits(normalizeIndianPhoneDigits(res.user.phone));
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
    setLoginBusy(true);
    try {
      const res = await apiRequest<{ accessToken: string; user: AuthUser }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ phone: toE164IndianPhone(phoneDigits), password }),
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
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleLogout() {
    await apiRequest('/auth/logout', { method: 'POST' });
    setAccessToken(null);
    setUser(null);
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

  async function openStatement(payoutId: string) {
    setError(null);
    try {
      const detail = await apiRequest<PayoutStatementDetail>(`/admin/payouts/${payoutId}`);
      setStatementDetail(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load payout statement');
    }
  }

  async function handleGenerateDrafts() {
    setError(null);
    setNotice(null);
    setActionBusy(true);
    try {
      const res = await apiRequest<{ createdCount: number }>('/admin/payouts/generate', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setNotice(`Generated ${res.createdCount} payout draft(s).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate drafts');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleApproveConfirm() {
    if (!confirmApprove) return;
    setActionBusy(true);
    setError(null);
    try {
      await apiRequest(`/admin/payouts/${confirmApprove.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setNotice(`Approved payout for ${confirmApprove.operatorName}.`);
      setConfirmApprove(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleMarkPaidConfirm() {
    if (!confirmMarkPaid) return;
    const ref = (bankRefInput[confirmMarkPaid.id] ?? '').trim();
    if (!ref) {
      setError('Enter the UTR / Bank Reference before marking paid.');
      setConfirmMarkPaid(null);
      return;
    }
    setActionBusy(true);
    setError(null);
    try {
      await apiRequest(`/admin/payouts/${confirmMarkPaid.id}/mark-paid`, {
        method: 'POST',
        body: JSON.stringify({ bankReference: ref }),
      });
      setNotice(`Marked payout for ${confirmMarkPaid.operatorName} as paid (${ref}).`);
      setConfirmMarkPaid(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mark paid failed');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleMarkFailedSubmit(e: FormEvent) {
    e.preventDefault();
    if (!failTarget) return;
    setActionBusy(true);
    setError(null);
    try {
      await apiRequest(`/admin/payouts/${failTarget.id}/mark-failed`, {
        method: 'POST',
        body: JSON.stringify({ reason: failReason.trim() }),
      });
      setNotice(`Marked payout for ${failTarget.operatorName} as failed.`);
      setFailTarget(null);
      setFailReason('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mark failed request errored');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCreateOperator(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setActionBusy(true);
    try {
      await apiRequest('/admin/operators', {
        method: 'POST',
        body: JSON.stringify({
          name: opName.trim(),
          slug: opSlug.trim(),
          commissionBps: Math.round(Number(opCommissionPct) * 100),
          minFarePaise: Math.round(Number(opMinFareRupees) * 100),
          gatewayFeeBearer: opFeeBearer,
          admin: {
            name: opAdminName.trim(),
            phone: toE164IndianPhone(opAdminPhoneDigits),
            password: opAdminPassword,
          },
        }),
      });
      setOpName('');
      setOpSlug('');
      setOpAdminName('');
      setOpAdminPhoneDigits('');
      setOpAdminPassword('');
      setNotice('Operator and operator admin account created.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create operator');
    } finally {
      setActionBusy(false);
    }
  }

  if (!user) {
    return (
      <section className="ui-stack">
        <div className="ui-dispatch-board">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <ShieldCheck size={22} aria-hidden="true" color="var(--color-sunlight-bg)" />
            <h2 style={{ margin: 0, fontSize: 'var(--text-xl)' }}>Super Admin Portal Login</h2>
          </div>
          <p style={{ margin: 'var(--space-1) 0 0', opacity: 0.9, fontSize: 'var(--text-sm)' }}>
            Manage operator onboarding, payouts, ledger reconciliation, and platform audit logs.
          </p>
        </div>

        <Card>
          {error && <Banner tone="danger">{error}</Banner>}

          <form onSubmit={(e) => void handleLogin(e)}>
            <div className="ui-grid-form">
              <PhoneField
                label="Admin Phone"
                value={phoneDigits}
                onChangeDigits={setPhoneDigits}
                required
              />
              <TextField
                label="Password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <div style={{ marginTop: 'var(--space-3)' }}>
              <Button type="submit" loading={loginBusy}>
                {t('common.signIn')}
              </Button>
            </div>
          </form>
        </Card>
      </section>
    );
  }

  return (
    <section className="ui-stack">
      <div className="ui-dispatch-board">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 'var(--space-3)',
            alignItems: 'center',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 'var(--text-xl)' }}>Super Admin Console</h2>
            <div style={{ marginTop: '4px', opacity: 0.9, fontSize: 'var(--text-sm)' }}>
              Platform payouts, ledger reconciliation, and operator governance
            </div>
            <div
              className="ui-row-actions"
              style={{ marginTop: 'var(--space-2)', alignItems: 'center' }}
            >
              {recon && (
                <Badge tone={recon.mismatchCount === 0 ? 'success' : 'danger'}>
                  Recon: <AnimatedNumber value={recon.totalPaymentsChecked} /> payments ·{' '}
                  {recon.mismatchCount} mismatches
                </Badge>
              )}
              {integrity && (
                <Badge tone={integrity.clean ? 'success' : 'danger'}>
                  Integrity: {integrity.clean ? 'Clean' : `${integrity.issueCount} issue(s)`}
                </Badge>
              )}
            </div>
          </div>

          <div className="ui-row-actions">
            <Button
              variant="secondary"
              onClick={() => void loadData()}
              loading={loading}
              style={{
                background: 'rgba(255,255,255,0.14)',
                borderColor: 'rgba(255,255,255,0.34)',
                color: '#ffffff',
              }}
            >
              <RefreshCw size={16} aria-hidden="true" />
              <span>Refresh</span>
            </Button>
            <Button sunlight onClick={() => void handleGenerateDrafts()} loading={actionBusy}>
              Generate Payout Drafts
            </Button>
            <Button
              variant="secondary"
              onClick={() => void handleLogout()}
              style={{
                background: 'rgba(255,255,255,0.08)',
                borderColor: 'rgba(255,255,255,0.24)',
                color: '#ffffff',
              }}
            >
              <LogOut size={16} aria-hidden="true" />
              <span>{t('common.logout')}</span>
            </Button>
          </div>
        </div>
      </div>

      {error && <Banner tone="danger">{error}</Banner>}
      <Toast message={notice} tone="success" onClose={() => setNotice(null)} />

      <Tabs<AdminTab>
        label="Super admin sections"
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { id: 'payouts', label: 'Payout Queue', count: payouts.length },
          { id: 'operators', label: 'Operators', count: operators.length },
          { id: 'health', label: 'Integrity & Recon' },
          { id: 'audit', label: 'Audit Log', count: auditLogs.length },
        ]}
      />

      {loading && payouts.length === 0 ? (
        <Skeleton variant="card" />
      ) : (
        <>
          {activeTab === 'payouts' && (
            <Card>
              <h3 style={{ marginTop: 0 }}>Payout Queue ({payouts.length})</h3>
              <ResponsiveTable
                rows={payouts}
                rowKey={(p) => p.id}
                columns={[
                  {
                    header: 'Operator & Period',
                    render: (p) => (
                      <div>
                        <div style={{ fontWeight: 700 }}>{p.operatorName}</div>
                        <div className="ui-muted">
                          {p.periodStart} → {p.periodEnd}
                        </div>
                      </div>
                    ),
                  },
                  {
                    header: 'Gross / Refunds',
                    render: (p) => (
                      <div className="ui-tabular">
                        <div>{formatInrIndian(p.grossPaise)}</div>
                        <div className="ui-muted">-{formatInrIndian(p.refundsPaise)} refunds</div>
                      </div>
                    ),
                  },
                  {
                    header: 'Commission / Fee',
                    render: (p) => (
                      <div className="ui-tabular">
                        <div>-{formatInrIndian(p.commissionPaise)} comm</div>
                        <div className="ui-muted">-{formatInrIndian(p.gatewayFeePaise)} fee</div>
                      </div>
                    ),
                  },
                  {
                    header: 'Net',
                    render: (p) => (
                      <strong className="ui-tabular">{formatInrIndian(p.netPaise)}</strong>
                    ),
                  },
                  {
                    header: 'Status',
                    render: (p) => (
                      <div>
                        <Badge
                          tone={
                            p.status === 'paid'
                              ? 'success'
                              : p.status === 'failed'
                                ? 'danger'
                                : p.status === 'approved'
                                  ? 'warning'
                                  : 'info'
                          }
                        >
                          {p.status}
                        </Badge>
                        {p.bankReference && <div className="ui-muted">UTR: {p.bankReference}</div>}
                        {p.failureReason && <div className="ui-error-text">{p.failureReason}</div>}
                      </div>
                    ),
                  },
                  {
                    header: 'Actions',
                    render: (p) => (
                      <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                        <Button variant="secondary" onClick={() => void openStatement(p.id)}>
                          Statement
                        </Button>
                        <Button variant="secondary" onClick={() => void downloadCsv(p.id)}>
                          <FileSpreadsheet size={16} aria-hidden="true" />
                          <span>CSV</span>
                        </Button>
                        {p.status === 'draft' && p.netPaise > 0 && (
                          <Button onClick={() => setConfirmApprove(p)}>Approve</Button>
                        )}
                        {p.status === 'approved' && (
                          <>
                            <input
                              placeholder="UTR / Bank Ref"
                              aria-label={`UTR for ${p.operatorName}`}
                              className="ui-input"
                              style={{ width: '140px' }}
                              value={bankRefInput[p.id] ?? ''}
                              onChange={(e) =>
                                setBankRefInput({ ...bankRefInput, [p.id]: e.target.value })
                              }
                            />
                            <Button onClick={() => setConfirmMarkPaid(p)}>Mark Paid</Button>
                            <Button variant="danger" onClick={() => setFailTarget(p)}>
                              Mark Failed
                            </Button>
                          </>
                        )}
                      </div>
                    ),
                  },
                ]}
                empty={
                  <EmptyState
                    title="No payouts in queue"
                    description="Click Generate Payout Drafts once completed trips have unsettled ledger entries."
                  />
                }
              />
            </Card>
          )}

          {activeTab === 'operators' && (
            <>
              <Card>
                <h3 style={{ marginTop: 0 }}>Onboard New Bus Operator</h3>
                <form onSubmit={(e) => void handleCreateOperator(e)}>
                  <div className="ui-grid-form">
                    <TextField
                      label="Operator Name"
                      value={opName}
                      onChange={(e) => setOpName(e.target.value)}
                      placeholder="Malabar Express Travels"
                      required
                    />
                    <TextField
                      label="Slug (lowercase-kebab)"
                      value={opSlug}
                      onChange={(e) => setOpSlug(e.target.value)}
                      placeholder="malabar-express"
                      required
                    />
                    <TextField
                      label="Commission (%)"
                      type="number"
                      step="0.5"
                      min="0"
                      max="50"
                      value={opCommissionPct}
                      onChange={(e) => setOpCommissionPct(e.target.value)}
                      required
                    />
                    <TextField
                      label="Minimum Fare (₹)"
                      type="number"
                      min="0"
                      value={opMinFareRupees}
                      onChange={(e) => setOpMinFareRupees(e.target.value)}
                      required
                    />
                    <SelectField
                      label="Gateway Fee Bearer"
                      value={opFeeBearer}
                      onChange={(e) => setOpFeeBearer(e.target.value as 'platform' | 'operator')}
                    >
                      <option value="platform">Platform pays</option>
                      <option value="operator">Operator pays</option>
                    </SelectField>
                    <TextField
                      label="Admin Full Name"
                      value={opAdminName}
                      onChange={(e) => setOpAdminName(e.target.value)}
                      required
                    />
                    <PhoneField
                      label="Admin Mobile Number"
                      value={opAdminPhoneDigits}
                      onChangeDigits={setOpAdminPhoneDigits}
                      required
                    />
                    <TextField
                      label="Admin Initial Password"
                      type="password"
                      value={opAdminPassword}
                      onChange={(e) => setOpAdminPassword(e.target.value)}
                      required
                    />
                  </div>
                  <Button type="submit" loading={actionBusy}>
                    Create Operator & Admin
                  </Button>
                </form>
              </Card>

              <Card>
                <h3 style={{ marginTop: 0 }}>Registered Operators ({operators.length})</h3>
                <ResponsiveTable
                  rows={operators}
                  rowKey={(op) => op.id}
                  columns={[
                    {
                      header: 'Operator',
                      render: (op) => (
                        <div>
                          <div style={{ fontWeight: 700 }}>{op.name}</div>
                          <div className="ui-muted">{op.slug}</div>
                        </div>
                      ),
                    },
                    {
                      header: 'Commercials',
                      render: (op) => (
                        <div>
                          <div>{(op.commissionBps / 100).toFixed(1)}% comm</div>
                          <div className="ui-muted">
                            Min {formatInrIndian(op.minFarePaise)} · Fee: {op.gatewayFeeBearer}
                          </div>
                        </div>
                      ),
                    },
                    {
                      header: 'Status',
                      render: (op) => (
                        <Badge tone={op.status === 'active' ? 'success' : 'neutral'}>
                          {op.status}
                        </Badge>
                      ),
                    },
                  ]}
                  empty={
                    <EmptyState
                      title="No operators onboarded yet"
                      description="Create your first bus operator account using the form above."
                    />
                  }
                />
              </Card>
            </>
          )}

          {activeTab === 'health' && (
            <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
              <Card>
                <h3 style={{ marginTop: 0 }}>Payment & Ledger Reconciliation</h3>
                {recon ? (
                  <Banner tone={recon.mismatchCount === 0 ? 'success' : 'danger'}>
                    Checked <strong>{recon.totalPaymentsChecked}</strong> payment records —{' '}
                    <strong>{recon.mismatchCount}</strong> mismatch(es) detected.
                  </Banner>
                ) : (
                  <Skeleton variant="line" />
                )}
              </Card>

              <Card>
                <h3 style={{ marginTop: 0 }}>Database Integrity Audit</h3>
                {integrity ? (
                  <>
                    <Banner
                      tone={integrity.clean ? 'success' : 'danger'}
                      title={
                        integrity.clean
                          ? 'All integrity invariants passed'
                          : `${integrity.issueCount} integrity issue(s) found`
                      }
                    >
                      Last checked: {formatDateShort(integrity.checkedAt)} ·{' '}
                      {formatTime12h(integrity.checkedAt)}
                    </Banner>
                    <div className="ui-grid-form" style={{ marginTop: 'var(--space-3)' }}>
                      <Card subtle>
                        <div className="ui-muted">Seat count mismatches</div>
                        <strong className="ui-tabular">
                          {integrity.checks.seatsMismatches.length}
                        </strong>
                      </Card>
                      <Card subtle>
                        <div className="ui-muted">Orphan bookings</div>
                        <strong className="ui-tabular">
                          {integrity.checks.orphanBookings.length}
                        </strong>
                      </Card>
                      <Card subtle>
                        <div className="ui-muted">Unledgered payments</div>
                        <strong className="ui-tabular">
                          {integrity.checks.unledgeredCapturedPayments.length}
                        </strong>
                      </Card>
                      <Card subtle>
                        <div className="ui-muted">Unledgered refunds</div>
                        <strong className="ui-tabular">
                          {integrity.checks.unledgeredProcessedRefunds.length}
                        </strong>
                      </Card>
                      <Card subtle>
                        <div className="ui-muted">Failed webhooks</div>
                        <strong className="ui-tabular">
                          {integrity.checks.failedWebhooks.length}
                        </strong>
                      </Card>
                    </div>
                  </>
                ) : (
                  <Skeleton variant="card" />
                )}
              </Card>
            </div>
          )}

          {activeTab === 'audit' && (
            <Card>
              <h3 style={{ marginTop: 0 }}>Platform Audit Log (Latest {auditLogs.length})</h3>
              <ResponsiveTable
                rows={auditLogs}
                rowKey={(a) => a.id}
                columns={[
                  {
                    header: 'Time (IST)',
                    render: (a) => (
                      <div>
                        <div>{formatTime12h(a.createdAt)}</div>
                        <div className="ui-muted">{formatDateShort(a.createdAt)}</div>
                      </div>
                    ),
                  },
                  {
                    header: 'Action & Entity',
                    render: (a) => (
                      <div>
                        <div style={{ fontWeight: 700 }}>{a.action}</div>
                        <div className="ui-muted">
                          {a.entity} {a.entityId ? `· ${a.entityId.slice(0, 8)}...` : ''}
                        </div>
                      </div>
                    ),
                  },
                  {
                    header: 'Actor',
                    render: (a) => (
                      <span className="ui-muted">
                        {a.actorUserId ? `${a.actorUserId.slice(0, 8)}...` : 'system'}
                      </span>
                    ),
                  },
                ]}
                empty={
                  <EmptyState
                    title="No audit events recorded"
                    description="Administrative actions will appear here automatically."
                  />
                }
              />
            </Card>
          )}
        </>
      )}

      <Modal
        open={Boolean(statementDetail)}
        title={`Payout Statement · ${statementDetail?.payout.operatorName ?? ''}`}
        onClose={() => setStatementDetail(null)}
      >
        {statementDetail && (
          <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
            <div className="ui-muted">
              Period: {statementDetail.payout.periodStart} → {statementDetail.payout.periodEnd} ·
              Net Payable:{' '}
              <strong className="ui-tabular">
                {formatInrIndian(statementDetail.payout.netPaise)}
              </strong>
            </div>
            {statementDetail.lineItems.length === 0 ? (
              <div className="ui-muted">No individual ledger entries linked (carry-forward).</div>
            ) : (
              <div style={{ maxHeight: '320px', overflowY: 'auto' }}>
                {statementDetail.lineItems.map((item) => (
                  <div
                    key={item.ledgerEntryId}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: 'var(--space-2) 0',
                      borderBottom: '1px solid var(--color-border)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600 }}>
                        {item.entryType} {item.ticketCode ? `· ${item.ticketCode}` : ''}
                      </div>
                      <div className="ui-muted">
                        {item.routeName ?? ''} {item.passengerName ? `· ${item.passengerName}` : ''}
                      </div>
                    </div>
                    <strong className="ui-tabular">{formatInrIndian(item.amountPaise)}</strong>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmApprove)}
        title={`Approve payout for ${confirmApprove?.operatorName ?? ''}?`}
        description={
          confirmApprove
            ? `Net payout of ${formatInrIndian(confirmApprove.netPaise)} (${confirmApprove.periodStart} to ${confirmApprove.periodEnd}) will move to approved status.`
            : ''
        }
        confirmLabel="Approve Payout"
        busy={actionBusy}
        onCancel={() => setConfirmApprove(null)}
        onConfirm={() => void handleApproveConfirm()}
      />

      <ConfirmDialog
        open={Boolean(confirmMarkPaid)}
        title={`Mark payout as PAID for ${confirmMarkPaid?.operatorName ?? ''}?`}
        description={
          confirmMarkPaid
            ? `Recording UTR "${bankRefInput[confirmMarkPaid.id] ?? ''}" for ${formatInrIndian(confirmMarkPaid.netPaise)}. This settles the payout period permanently.`
            : ''
        }
        confirmLabel="Confirm Mark Paid"
        busy={actionBusy}
        onCancel={() => setConfirmMarkPaid(null)}
        onConfirm={() => void handleMarkPaidConfirm()}
      />

      <Modal
        open={Boolean(failTarget)}
        title={`Mark payout failed — ${failTarget?.operatorName ?? ''}`}
        onClose={() => {
          setFailTarget(null);
          setFailReason('');
        }}
      >
        <form onSubmit={(e) => void handleMarkFailedSubmit(e)}>
          <TextField
            label="Bank failure reason"
            value={failReason}
            onChange={(e) => setFailReason(e.target.value)}
            placeholder="e.g. IFSC mismatch / beneficiary account closed"
            required
          />
          <div className="ui-row-actions" style={{ justifyContent: 'flex-end' }}>
            <Button
              variant="secondary"
              onClick={() => {
                setFailTarget(null);
                setFailReason('');
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button variant="danger" type="submit" loading={actionBusy}>
              Confirm Failed
            </Button>
          </div>
        </form>
      </Modal>
    </section>
  );
}
