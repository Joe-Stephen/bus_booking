import { useState } from 'react';
import {
  Badge,
  Banner,
  BottomSheet,
  Button,
  Card,
  ConfirmDialog,
  DatePicker,
  EmptyState,
  ErrorState,
  OTPInput,
  PhoneField,
  PriceBreakdown,
  ResponsiveTable,
  Skeleton,
  StatusChip,
  Stepper,
  Tabs,
  TextField,
  Timeline,
} from '../ui';

export function UiPreviewPage() {
  const [phone, setPhone] = useState('9876543210');
  const [otp, setOtp] = useState('123456');
  const [date, setDate] = useState('2026-12-18');
  const [seats, setSeats] = useState(2);
  const [tab, setTab] = useState<'all' | 'malayalam' | 'states'>('all');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  return (
    <section>
      <Card>
        <h2 style={{ marginTop: 0 }}>UI Component Library Preview (Dev Only)</h2>
        <Tabs
          label="Preview sections"
          value={tab}
          onChange={setTab}
          items={[
            { id: 'all', label: 'Controls & Badges' },
            { id: 'malayalam', label: 'Malayalam Layout' },
            { id: 'states', label: 'States & Tables' },
          ]}
        />

        {(tab === 'all' || tab === 'malayalam') && (
          <>
            <div className="ui-row-actions" style={{ marginBottom: 'var(--space-3)' }}>
              <Button>Primary ₹360</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="danger" onClick={() => setConfirmOpen(true)}>
                Danger Dialog
              </Button>
              <Button variant="secondary" onClick={() => setSheetOpen(true)}>
                Open Sheet
              </Button>
            </div>
            <div className="ui-row-actions" style={{ marginBottom: 'var(--space-3)' }}>
              <StatusChip status="confirmed" label="Confirmed" />
              <StatusChip status="pending_payment" label="Payment pending" />
              <StatusChip status="cancelled" label="Cancelled" />
              <Badge tone="info">3 seats left</Badge>
            </div>
            <div className="ui-grid-form">
              <TextField label="Passenger Name" placeholder="Name as on ID" />
              <PhoneField label="Mobile Number" value={phone} onChangeDigits={setPhone} />
              <DatePicker label="Journey Date" value={date} onChange={setDate} />
              <Stepper label="Seats" value={seats} min={1} max={6} onChange={setSeats} />
            </div>
            <OTPInput value={otp} onChange={setOtp} />
          </>
        )}

        {tab === 'malayalam' && (
          <Card subtle>
            <h3 style={{ marginTop: 0 }}>Malayalam Expansion Test</h3>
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
                  title: 'എറണാകുളം വൈറ്റില ഹബ്ബ് (Ernakulam Vyttila Mobility Hub)',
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
      <BottomSheet open={sheetOpen} title="Live ETA Sheet" onClose={() => setSheetOpen(false)}>
        <p style={{ marginTop: 0 }}>Next stop: Chalakudy Town · 8 min away</p>
      </BottomSheet>
    </section>
  );
}
