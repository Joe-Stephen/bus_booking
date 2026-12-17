import { useState } from 'react';
import { renderQrSvg } from '../lib/qr-svg';
import {
  AnimatedNumber,
  Badge,
  Banner,
  BottomSheet,
  Button,
  Card,
  ConfirmDialog,
  CountdownRing,
  DatePicker,
  EmptyState,
  ErrorState,
  ListItem,
  LiveSeatPill,
  OTPInput,
  OccupancyBar,
  PaymentWaitingCard,
  PhoneField,
  PriceBreakdown,
  PrintedTicketCard,
  ResponsiveTable,
  RoadBusLoader,
  Skeleton,
  StatusChip,
  Stepper,
  Tabs,
  TextField,
  Timeline,
  ToggleSwitch,
  setForcedMotionLite,
  useMotionMode,
} from '../ui';

export function UiPreviewPage() {
  const [phone, setPhone] = useState('9876543210');
  const [otp, setOtp] = useState('123456');
  const [date, setDate] = useState('2026-12-18');
  const [seats, setSeats] = useState(2);
  const [liveSeats, setLiveSeats] = useState(14);
  const [tab, setTab] = useState<'controls' | 'motion' | 'malayalam' | 'states'>('controls');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [ticketKey, setTicketKey] = useState(1);
  const [pushOn, setPushOn] = useState(true);
  const { reducedMotion, forcedLite } = useMotionMode();

  const sampleQr = renderQrSvg('KLR80421', 124);

  return (
    <section>
      <Card>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 'var(--space-3)',
            flexWrap: 'wrap',
            marginBottom: 'var(--space-3)',
          }}
        >
          <div>
            <h2 style={{ margin: 0 }}>UI Component & Motion Gallery (Dev Only)</h2>
            <div className="ui-muted">
              Direction 1: Chalo Livery · Active motion mode:{' '}
              <strong>{reducedMotion ? 'Lite / Reduced Motion' : 'Full Motion'}</strong>
            </div>
          </div>
          <div className="ui-row-actions">
            <Button
              variant={forcedLite ? 'accent' : 'secondary'}
              onClick={() => setForcedMotionLite(forcedLite ? false : true)}
            >
              {forcedLite ? 'Lite Mode: ON' : 'Force Lite Mode'}
            </Button>
            {forcedLite !== null && (
              <Button variant="ghost" onClick={() => setForcedMotionLite(null)}>
                Auto
              </Button>
            )}
          </div>
        </div>

        <Tabs
          label="Preview sections"
          value={tab}
          onChange={setTab}
          items={[
            { id: 'controls', label: 'Controls & Badges' },
            { id: 'motion', label: 'Loaders & Signature Ticket' },
            { id: 'malayalam', label: 'Malayalam Layout' },
            { id: 'states', label: 'States & Tables' },
          ]}
        />

        {tab === 'controls' && (
          <>
            <div className="ui-row-actions" style={{ marginBottom: 'var(--space-3)' }}>
              <Button>Primary ₹360</Button>
              <Button variant="accent">Accent Pay</Button>
              <Button variant="secondary">Secondary</Button>
              <Button loading>Saving</Button>
              <Button variant="danger" onClick={() => setConfirmOpen(true)}>
                Danger Dialog
              </Button>
              <Button variant="secondary" onClick={() => setSheetOpen(true)}>
                Drag Sheet
              </Button>
            </div>
            <div className="ui-row-actions" style={{ marginBottom: 'var(--space-3)' }}>
              <StatusChip status="confirmed" label="Confirmed" />
              <StatusChip status="in_progress" label="In transit" />
              <StatusChip status="pending_payment" label="Payment pending" />
              <StatusChip status="cancelled" label="Cancelled" />
              <LiveSeatPill seatsAvailable={liveSeats} label={`${liveSeats} seats left`} />
              <Button variant="ghost" onClick={() => setLiveSeats((s) => (s <= 2 ? 14 : s - 3))}>
                Tick seats
              </Button>
            </div>
            <div className="ui-grid-form">
              <TextField label="Passenger Name" placeholder="Name as on ID" />
              <PhoneField label="Mobile Number" value={phone} onChangeDigits={setPhone} />
              <DatePicker label="Journey Date" value={date} onChange={setDate} />
              <Stepper label="Seats" value={seats} min={1} max={6} onChange={setSeats} />
            </div>
            <div className="ui-grid-form">
              <OTPInput value={otp} onChange={setOtp} />
              <ToggleSwitch
                label="Push alerts (reminders & delays)"
                checked={pushOn}
                onChange={setPushOn}
              />
            </div>
          </>
        )}

        {tab === 'motion' && (
          <div style={{ display: 'grid', gap: 'var(--space-4)' }}>
            <RoadBusLoader label="Checking buses along Thrissur – Vyttila route..." />
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-4)',
                flexWrap: 'wrap',
              }}
            >
              <CountdownRing
                remainingSeconds={165}
                totalSeconds={300}
                label="Seats reserved for 2:45"
              />
              <div>
                <div className="ui-muted">Refund count-up</div>
                <strong style={{ fontSize: 'var(--text-2xl)', fontFamily: 'var(--font-display)' }}>
                  <AnimatedNumber value={324} formatter={(n) => `₹${Math.round(n)}`} />
                </strong>
              </div>
              <OccupancyBar booked={28} total={40} />
            </div>

            <PaymentWaitingCard
              holdSecondsRemaining={220}
              step={2}
              amountLabel="₹360"
              onPayClick={() => {}}
              onSyncClick={() => {}}
            />

            <div>
              <div className="ui-row-actions" style={{ marginBottom: 'var(--space-2)' }}>
                <strong>Signature Ticket (Tap ticket to skip animation)</strong>
                <Button variant="secondary" onClick={() => setTicketKey((k) => k + 1)}>
                  Replay Ticket Issue
                </Button>
              </div>
              <PrintedTicketCard
                key={ticketKey}
                animateIssue
                stubCodeLabel="Boarding code"
                ticketCode="KLR80421"
                qrSvgMarkup={sampleQr}
                header={
                  <>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <strong>Malabar Express · Malabar Cruiser</strong>
                      <Badge tone="success">Confirmed</Badge>
                    </div>
                    <div className="ui-muted">
                      Thrissur Sakthan Stand → Ernakulam Vyttila Hub · 8:30 AM
                    </div>
                  </>
                }
              />
            </div>
          </div>
        )}

        {tab === 'malayalam' && (
          <Card subtle>
            <h3 style={{ marginTop: 0 }}>Malayalam Layout & Typography Check</h3>
            <Timeline
              items={[
                {
                  id: 's1',
                  title: 'തൃശ്ശൂർ ശക്തൻ സ്റ്റാൻഡ് (Thrissur Sakthan Stand)',
                  subtitle: 'ബോർഡിംഗ് പോയിന്റ് · Boarding stop',
                  timeLabel: '6:30 AM',
                  highlighted: true,
                },
                {
                  id: 's2',
                  title: 'എറണാകുളം വൈറ്റില മൊബിലിറ്റി ഹബ്ബ് (Vyttila Hub)',
                  subtitle: 'ഇറങ്ങേണ്ട സ്ഥലം · Destination',
                  timeLabel: '8:30 AM',
                },
              ]}
            />
          </Card>
        )}

        {tab === 'states' && (
          <>
            <Banner tone="info" title="UPI Checkout">
              Complete payment in your UPI app, then return here.
            </Banner>
            <PriceBreakdown unitFarePaise={18000} seatsCount={seats} totalPaise={18000 * seats} />
            <Skeleton variant="card" />
            <EmptyState title="No buses found" description="Try picking Tomorrow instead." />
            <ErrorState message="Could not load buses. Please try again." onRetry={() => {}} />
            <ResponsiveTable
              rows={[
                { id: '1', route: 'Thrissur - Ernakulam', status: 'confirmed', amount: '₹360' },
              ]}
              rowKey={(r) => r.id}
              columns={[
                { header: 'Route', render: (r) => r.route },
                { header: 'Status', render: (r) => <StatusChip status={r.status} /> },
                { header: 'Fare', render: (r) => r.amount },
              ]}
              empty={null}
            />
            <ListItem title="Static list row" subtitle="Supporting subtitle" trailing="₹180" />
          </>
        )}
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        title="Confirm action?"
        description="Focus trap & Escape keyboard dismissal check."
        confirmLabel="Yes, confirm"
        danger
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => setConfirmOpen(false)}
      />
      <BottomSheet
        open={sheetOpen}
        title="Live ETA Sheet (Drag Down)"
        onClose={() => setSheetOpen(false)}
      >
        <p style={{ marginTop: 0 }}>Next stop: Chalakudy Town · 8 min away</p>
      </BottomSheet>
    </section>
  );
}
