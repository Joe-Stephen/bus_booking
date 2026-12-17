import { APP_TIMEZONE, type AuthUser, type RefundRule } from '@bus-booking/shared';
import { Bus, LogOut, Printer, QrCode, RefreshCw, TicketCheck } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { apiRequest, getAccessToken, setAccessToken } from '../api';
import { MapView } from '../components/MapView';
import { RefundPolicyTable } from '../components/RefundPolicyTable';
import {
  formatDateShort,
  formatInrIndian,
  formatTime12h,
  plainBookingStatus,
  plainTripStatus,
  t,
} from '../i18n';
import { renderQrSvg } from '../lib/qr-svg';
import {
  AnimatedNumber,
  Badge,
  Banner,
  Button,
  Card,
  ConductorStampSvg,
  ConfirmDialog,
  EmptyState,
  OccupancyBar,
  PhoneField,
  ResponsiveTable,
  SelectField,
  Skeleton,
  StatusChip,
  Tabs,
  TextField,
  Toast,
  normalizeIndianPhoneDigits,
  toE164IndianPhone,
} from '../ui';

interface OperatorProfile {
  id: string;
  name: string;
  slug: string;
  commissionBps: number;
  gatewayFeeBearer: string;
  minFarePaise: number;
}

interface StopItem {
  id: string;
  name: string;
  lat: number;
  lng: number;
  shared: boolean;
}

interface RouteItem {
  id: string;
  name: string;
  minFarePaise: number | null;
  status: string;
  stops: Array<{ stopId: string; name: string; seq: number; offsetMinutesFromStart: number }>;
  stopFares: Array<{ fromStopId: string; toStopId: string; farePaise: number }>;
}

interface BusItem {
  id: string;
  regNo: string;
  name: string;
  seatsTotal: number;
  status: string;
}

interface DriverItem {
  id: string;
  name: string | null;
  phone: string;
  status: string;
}

interface DriverAssignmentItem {
  id: string;
  driverName: string | null;
  busRegNo: string;
  activeFrom: string;
}

interface RefundPolicyItem {
  id: string;
  name: string;
  isDefault: boolean;
  rules: RefundRule[];
}

interface ScheduleItem {
  id: string;
  routeName: string;
  busRegNo: string;
  departureTime: string;
  daysOfWeek: number[];
  farePaise: number;
  activeFrom: string;
  status: string;
}

interface OperatorTripItem {
  id: string;
  routeName: string;
  busRegNo: string;
  serviceDate: string;
  departsAt: string;
  seatsTotal: number;
  seatsAvailable: number;
  farePaise: number;
  status: string;
}

interface OperatorBookingItem {
  id: string;
  tripId: string;
  ticketCode: string;
  passengerName: string;
  passengerPhoneMasked: string;
  seatsCount: number;
  amountPaise: number;
  status: string;
  serviceDate: string;
  departsAt: string;
  routeName: string;
  busRegNo: string;
  boardingStopName: string;
  alightingStopName: string;
  createdAt: string;
}

interface QrTokenItem {
  id: string;
  targetType: 'bus' | 'route';
  busId: string | null;
  busLabel: string | null;
  routeId: string | null;
  routeName: string | null;
  qrToken: string | null;
  qrPath: string | null;
  createdAt: string;
}

interface VerifiedTicket {
  bookingId: string;
  ticketCode: string;
  status: string;
  validForBoarding: boolean;
  passengerName: string;
  passengerPhoneMasked: string;
  seatsCount: number;
  amountPaise: number;
  serviceDate: string;
  departsAt: string;
  routeName: string;
  busRegNo: string;
  boardingStopName: string;
  alightingStopName: string;
}

interface FleetActiveItem {
  tripId: string;
  routeName: string;
  busRegNo: string;
  busName: string;
  latestLocation: { lat: number; lng: number; heading: number | null; ts: number } | null;
  eta: { nextStopName: string; etaSeconds: number } | null;
}

interface OperatorPayoutItem {
  id: string;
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
}

interface OperatorPayoutOverview {
  items: OperatorPayoutItem[];
  pendingSummary: {
    grossPaise: number;
    refundsPaise: number;
    commissionPaise: number;
    gatewayFeePaise: number;
    carryForwardInPaise: number;
    netPaise: number;
  };
  nextPayoutDate: string;
}

type TabKey = 'today' | 'trips' | 'routes' | 'fleet' | 'qr' | 'map' | 'payouts';

function todayIst(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function OperatorDashboard() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [operator, setOperator] = useState<OperatorProfile | null>(null);
  const [phoneDigits, setPhoneDigits] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>('today');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [stops, setStops] = useState<StopItem[]>([]);
  const [routes, setRoutes] = useState<RouteItem[]>([]);
  const [buses, setBuses] = useState<BusItem[]>([]);
  const [drivers, setDrivers] = useState<DriverItem[]>([]);
  const [assignments, setAssignments] = useState<DriverAssignmentItem[]>([]);
  const [policies, setPolicies] = useState<RefundPolicyItem[]>([]);
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [trips, setTrips] = useState<OperatorTripItem[]>([]);
  const [recentBookings, setRecentBookings] = useState<OperatorBookingItem[]>([]);

  // Stop form
  const [stopName, setStopName] = useState('');
  const [stopLat, setStopLat] = useState('10.5161');
  const [stopLng, setStopLng] = useState('76.2144');

  // Integrated route + stops + stop-to-stop fares builder
  const [routeName, setRouteName] = useState('');
  const [routeMinRupees, setRouteMinRupees] = useState('');
  const [selectedStops, setSelectedStops] = useState<
    Array<{ stopId: string; offsetMinutesFromStart: number }>
  >([]);
  const [fareMatrixRupees, setFareMatrixRupees] = useState<Record<string, string>>({});

  // Bus form
  const [busRegNo, setBusRegNo] = useState('');
  const [busName, setBusName] = useState('');
  const [busSeats, setBusSeats] = useState('40');

  // Driver form
  const [driverName, setDriverName] = useState('');
  const [driverPhoneDigits, setDriverPhoneDigits] = useState('');
  const [driverPassword, setDriverPassword] = useState('');
  const [assignDriverId, setAssignDriverId] = useState('');
  const [assignBusId, setAssignBusId] = useState('');

  // Schedule form
  const [schedRouteId, setSchedRouteId] = useState('');
  const [schedBusId, setSchedBusId] = useState('');
  const [schedTime, setSchedTime] = useState('07:00');
  const [schedFareRupees, setSchedFareRupees] = useState('150');
  const [schedActiveFrom, setSchedActiveFrom] = useState(() => todayIst());

  // Refund policy form
  const [policyName, setPolicyName] = useState('Standard Policy');
  const [policyRulesText, setPolicyRulesText] = useState('24:90,6:50,0:0');

  // Confirmations & Actions
  const [cancelTripTarget, setCancelTripTarget] = useState<OperatorTripItem | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [rotateTarget, setRotateTarget] = useState<{
    targetType: 'bus' | 'route';
    id: string;
    label: string;
  } | null>(null);
  const [rotateBusy, setRotateBusy] = useState(false);

  // QR stickers & conductor ticket verification
  const [qrTokens, setQrTokens] = useState<QrTokenItem[]>([]);
  const [verifyCode, setVerifyCode] = useState('');
  const [verifiedTicket, setVerifiedTicket] = useState<VerifiedTicket | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [fleetActive, setFleetActive] = useState<FleetActiveItem[]>([]);
  const [payoutOverview, setPayoutOverview] = useState<OperatorPayoutOverview | null>(null);

  const loadFleet = useCallback(async () => {
    const res = await apiRequest<{ items: FleetActiveItem[] }>('/operator/tracking/active');
    setFleetActive(res.items);
  }, []);

  const loadPayouts = useCallback(async () => {
    const res = await apiRequest<OperatorPayoutOverview>('/operator/payouts?limit=25');
    setPayoutOverview(res);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [
        opRes,
        stopsRes,
        routesRes,
        busesRes,
        driversRes,
        assignRes,
        polRes,
        schedRes,
        tripRes,
        qrRes,
        bookingsRes,
        payoutsRes,
      ] = await Promise.all([
        apiRequest<{ operator: OperatorProfile }>('/operator/me'),
        apiRequest<{ items: StopItem[] }>('/operator/stops'),
        apiRequest<{ items: RouteItem[] }>('/operator/routes'),
        apiRequest<{ items: BusItem[] }>('/operator/buses'),
        apiRequest<{ items: DriverItem[] }>('/operator/drivers'),
        apiRequest<{ items: DriverAssignmentItem[] }>('/operator/driver-assignments'),
        apiRequest<{ items: RefundPolicyItem[] }>('/operator/refund-policy'),
        apiRequest<{ items: ScheduleItem[] }>('/operator/schedules'),
        apiRequest<{ items: OperatorTripItem[] }>('/operator/trips?limit=50'),
        apiRequest<{ items: QrTokenItem[] }>('/operator/qr-tokens'),
        apiRequest<{ items: OperatorBookingItem[] }>('/operator/bookings?limit=20'),
        apiRequest<OperatorPayoutOverview>('/operator/payouts?limit=25'),
      ]);
      setOperator(opRes.operator);
      setStops(stopsRes.items);
      setRoutes(routesRes.items);
      setBuses(busesRes.items);
      setDrivers(driversRes.items);
      setAssignments(assignRes.items);
      setPolicies(polRes.items);
      setSchedules(schedRes.items);
      setTrips(tripRes.items);
      setQrTokens(qrRes.items);
      setRecentBookings(bookingsRes.items);
      setPayoutOverview(payoutsRes);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (getAccessToken()) {
      void apiRequest<{ user: AuthUser }>('/auth/me')
        .then((res) => {
          if (res.user.role === 'operator_admin') {
            setUser(res.user);
            setPhoneDigits(normalizeIndianPhoneDigits(res.user.phone));
            return loadAll();
          }
          return undefined;
        })
        .catch(() => setUser(null));
    }
  }, [loadAll]);

  const stopNameById = useMemo(() => new Map(stops.map((s) => [s.id, s.name])), [stops]);
  const todayStr = todayIst();
  const todaysTrips = useMemo(() => {
    const exactToday = trips.filter((tr) => tr.serviceDate === todayStr);
    return exactToday.length > 0 ? exactToday : trips.slice(0, 8);
  }, [trips, todayStr]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoginBusy(true);
    try {
      const res = await apiRequest<{ accessToken: string; user: AuthUser }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ phone: toE164IndianPhone(phoneDigits), password }),
      });
      if (res.user.role !== 'operator_admin') {
        setError('This portal is for operator admins only.');
        return;
      }
      setAccessToken(res.accessToken);
      setUser(res.user);
      await loadAll();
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
    setOperator(null);
  }

  async function handleAddStop(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/operator/stops', {
        method: 'POST',
        body: JSON.stringify({
          name: stopName,
          lat: Number(stopLat),
          lng: Number(stopLng),
        }),
      });
      setStopName('');
      setNotice('Stop created.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create stop');
    }
  }

  function addStopToBuilder(stopId: string) {
    if (!stopId || selectedStops.some((s) => s.stopId === stopId)) return;
    const prevOffset = selectedStops[selectedStops.length - 1]?.offsetMinutesFromStart ?? 0;
    const nextOffset = selectedStops.length === 0 ? 0 : prevOffset + 30;
    setSelectedStops([...selectedStops, { stopId, offsetMinutesFromStart: nextOffset }]);
  }

  async function handleCreateRoute(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const stopsPayload = selectedStops.map((s, idx) => ({
        stopId: s.stopId,
        seq: idx + 1,
        offsetMinutesFromStart: s.offsetMinutesFromStart,
      }));
      const defaultMinRupees = operator ? operator.minFarePaise / 100 : 100;
      const stopFares: Array<{ fromStopId: string; toStopId: string; farePaise: number }> = [];
      for (let i = 0; i < selectedStops.length; i++) {
        for (let j = i + 1; j < selectedStops.length; j++) {
          const from = selectedStops[i];
          const to = selectedStops[j];
          if (!from || !to) continue;
          const key = `${from.stopId}:${to.stopId}`;
          const rupees = Number(fareMatrixRupees[key] ?? defaultMinRupees);
          stopFares.push({
            fromStopId: from.stopId,
            toStopId: to.stopId,
            farePaise: Math.round(rupees * 100),
          });
        }
      }

      await apiRequest('/operator/routes', {
        method: 'POST',
        body: JSON.stringify({
          name: routeName,
          minFarePaise: routeMinRupees ? Math.round(Number(routeMinRupees) * 100) : null,
          stops: stopsPayload,
          stopFares,
        }),
      });

      setRouteName('');
      setRouteMinRupees('');
      setSelectedStops([]);
      setFareMatrixRupees({});
      setNotice('Route and stop-to-stop fares saved.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create route');
    }
  }

  async function handleCreateBus(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/operator/buses', {
        method: 'POST',
        body: JSON.stringify({
          regNo: busRegNo,
          name: busName,
          seatsTotal: Number(busSeats),
        }),
      });
      setBusRegNo('');
      setBusName('');
      setNotice('Bus added.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create bus');
    }
  }

  async function handleCreateDriver(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/operator/drivers', {
        method: 'POST',
        body: JSON.stringify({
          name: driverName,
          phone: toE164IndianPhone(driverPhoneDigits),
          password: driverPassword,
        }),
      });
      setDriverName('');
      setDriverPhoneDigits('');
      setDriverPassword('');
      setNotice('Driver created.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create driver');
    }
  }

  async function handleAssignDriver(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/operator/driver-assignments', {
        method: 'POST',
        body: JSON.stringify({
          driverUserId: assignDriverId,
          busId: assignBusId,
          activeFrom: new Date().toISOString(),
        }),
      });
      setNotice('Driver assigned to bus.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to assign driver');
    }
  }

  async function handleCreateSchedule(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/operator/schedules', {
        method: 'POST',
        body: JSON.stringify({
          routeId: schedRouteId,
          busId: schedBusId,
          departureTime: schedTime,
          daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
          farePaise: Math.round(Number(schedFareRupees) * 100),
          activeFrom: schedActiveFrom,
        }),
      });
      setNotice('Schedule created and upcoming trips generated.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create schedule');
    }
  }

  async function handleCreatePolicy(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const rules = policyRulesText.split(',').map((chunk) => {
        const [hrs, pct] = chunk.trim().split(':');
        return { minHoursBefore: Number(hrs), refundPercent: Number(pct) };
      });
      await apiRequest('/operator/refund-policy', {
        method: 'POST',
        body: JSON.stringify({ name: policyName, rules, isDefault: true }),
      });
      setNotice('Refund policy saved as default.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save refund policy');
    }
  }

  async function handleGenerateTrips() {
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ generatedCount: number }>('/operator/trips/generate', {
        method: 'POST',
        body: JSON.stringify({ windowDays: 30 }),
      });
      setNotice(`Generated ${res.generatedCount} trips.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate trips');
    }
  }

  async function confirmCancelTrip() {
    if (!cancelTripTarget) return;
    setCancelBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ cancelledBookingsCount: number }>(
        `/operator/trips/${cancelTripTarget.id}/cancel`,
        { method: 'POST', body: JSON.stringify({ reason: 'operator_cancelled' }) },
      );
      setCancelTripTarget(null);
      setNotice(
        `Trip cancelled; ${res.cancelledBookingsCount} confirmed booking(s) refunded 100%.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel trip');
    } finally {
      setCancelBusy(false);
    }
  }

  async function confirmRotateQr() {
    if (!rotateTarget) return;
    setRotateBusy(true);
    setError(null);
    setNotice(null);
    try {
      const endpoint =
        rotateTarget.targetType === 'bus'
          ? `/operator/buses/${rotateTarget.id}/qr/rotate`
          : `/operator/routes/${rotateTarget.id}/qr/rotate`;
      await apiRequest(endpoint, { method: 'POST', body: JSON.stringify({}) });
      setNotice(`Rotated QR code for ${rotateTarget.label}. Previous QR stickers are now invalid.`);
      setRotateTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rotate QR code');
    } finally {
      setRotateBusy(false);
    }
  }

  async function handleVerifyTicket(e: FormEvent) {
    e.preventDefault();
    setVerifyError(null);
    setVerifiedTicket(null);
    try {
      const res = await apiRequest<{ ticket: VerifiedTicket }>(
        `/operator/tickets/verify?code=${encodeURIComponent(verifyCode.trim())}`,
      );
      setVerifiedTicket(res.ticket);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Ticket not found');
    }
  }

  if (!user) {
    return (
      <section className="ui-stack">
        <div className="ui-dispatch-board">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <Bus size={22} aria-hidden="true" color="var(--color-sunlight-bg)" />
            <h2 style={{ margin: 0, fontSize: 'var(--text-xl)' }}>Operator Admin Login</h2>
          </div>
          <p style={{ margin: 'var(--space-1) 0 0', opacity: 0.9, fontSize: 'var(--text-sm)' }}>
            Manage departures, stop-to-stop fares, driver assignments, ticket verification, and
            payouts.
          </p>
        </div>

        <Card>
          {error && <Banner tone="danger">{error}</Banner>}

          <form onSubmit={(e) => void handleLogin(e)}>
            <div className="ui-grid-form">
              <PhoneField
                label="Operator admin phone"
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

  const tripColumns = [
    {
      header: 'Departure (IST)',
      render: (trip: OperatorTripItem) => (
        <div>
          <div style={{ fontWeight: 700 }}>{formatTime12h(trip.departsAt)}</div>
          <div className="ui-muted">{formatDateShort(trip.serviceDate)}</div>
        </div>
      ),
    },
    {
      header: 'Route & Bus',
      render: (trip: OperatorTripItem) => (
        <div>
          <div style={{ fontWeight: 600 }}>{trip.routeName}</div>
          <div className="ui-muted">{trip.busRegNo}</div>
        </div>
      ),
    },
    {
      header: 'Occupancy',
      render: (trip: OperatorTripItem) => (
        <OccupancyBar
          booked={Math.max(0, trip.seatsTotal - trip.seatsAvailable)}
          total={trip.seatsTotal}
        />
      ),
    },
    {
      header: 'Base Fare',
      render: (trip: OperatorTripItem) => (
        <span className="ui-tabular">{formatInrIndian(trip.farePaise)}</span>
      ),
    },
    {
      header: 'Status',
      render: (trip: OperatorTripItem) => (
        <StatusChip status={trip.status} label={plainTripStatus(trip.status)} />
      ),
    },
    {
      header: 'Action',
      render: (trip: OperatorTripItem) =>
        trip.status === 'scheduled' ? (
          <Button variant="secondary" onClick={() => setCancelTripTarget(trip)}>
            Cancel Trip
          </Button>
        ) : (
          <span className="ui-muted">—</span>
        ),
    },
  ];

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
            <h2 style={{ margin: 0, fontSize: 'var(--text-xl)' }}>
              {operator?.name ?? 'Operator Dashboard'}
            </h2>
            {operator && (
              <div
                style={{ marginTop: 'var(--space-1)', opacity: 0.9, fontSize: 'var(--text-sm)' }}
              >
                Min Fare: <strong>{formatInrIndian(operator.minFarePaise)}</strong> · Commission:{' '}
                <strong>{(operator.commissionBps / 100).toFixed(1)}%</strong> · Gateway Fee:{' '}
                {operator.gatewayFeeBearer}
              </div>
            )}
          </div>
          <div className="ui-row-actions">
            <Button
              variant="secondary"
              onClick={() => void loadAll()}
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

      <Tabs<TabKey>
        label="Operator sections"
        value={activeTab}
        onChange={(next) => {
          setActiveTab(next);
          if (next === 'map') void loadFleet().catch((err: Error) => setError(err.message));
          if (next === 'payouts' || next === 'today') {
            void loadPayouts().catch((err: Error) => setError(err.message));
          }
        }}
        items={[
          { id: 'today', label: 'Today', count: todaysTrips.length },
          { id: 'trips', label: 'Trips & Schedules', count: trips.length },
          { id: 'routes', label: 'Routes & Fares', count: routes.length },
          { id: 'fleet', label: 'Fleet & Drivers', count: buses.length },
          { id: 'qr', label: 'QR & Verify' },
          { id: 'map', label: 'Live Map' },
          { id: 'payouts', label: 'Payouts & Policy' },
        ]}
      />

      {loading && trips.length === 0 ? (
        <div className="ui-stack">
          <Skeleton variant="card" />
          <Skeleton variant="card" />
        </div>
      ) : (
        <>
          {activeTab === 'today' && (
            <>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: 'var(--space-3)',
                  marginBottom: 'var(--space-3)',
                }}
              >
                <Card>
                  <div className="ui-muted">Today&apos;s / Next Departures</div>
                  <div
                    className="ui-tabular"
                    style={{ fontSize: 'var(--text-2xl)', fontWeight: 700 }}
                  >
                    <AnimatedNumber value={todaysTrips.length} />
                  </div>
                  <div className="ui-muted">
                    {todaysTrips.filter((tr) => tr.status === 'in_progress').length} currently in
                    transit
                  </div>
                </Card>
                <Card>
                  <div className="ui-muted">Pending Unsettled Balance</div>
                  <div
                    className="ui-tabular"
                    style={{
                      fontSize: 'var(--text-2xl)',
                      fontWeight: 700,
                      color: 'var(--color-primary)',
                    }}
                  >
                    {payoutOverview ? (
                      <AnimatedNumber
                        value={payoutOverview.pendingSummary.netPaise}
                        formatter={(n) => formatInrIndian(Math.round(n))}
                      />
                    ) : (
                      '—'
                    )}
                  </div>
                  <div className="ui-muted">
                    Next payout:{' '}
                    {payoutOverview ? formatDateShort(payoutOverview.nextPayoutDate) : '—'}
                  </div>
                </Card>
                <Card>
                  <div className="ui-muted">Recent Bookings</div>
                  <div
                    className="ui-tabular"
                    style={{ fontSize: 'var(--text-2xl)', fontWeight: 700 }}
                  >
                    <AnimatedNumber value={recentBookings.length} />
                  </div>
                  <div style={{ marginTop: 'var(--space-1)' }}>
                    <Button variant="secondary" onClick={() => setActiveTab('qr')}>
                      <TicketCheck size={16} aria-hidden="true" />
                      <span>Verify Ticket</span>
                    </Button>
                  </div>
                </Card>
              </div>

              <Card>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 'var(--space-2)',
                    flexWrap: 'wrap',
                    marginBottom: 'var(--space-3)',
                  }}
                >
                  <h3 style={{ margin: 0 }}>Upcoming Departures</h3>
                  <Button variant="secondary" onClick={() => setActiveTab('trips')}>
                    Manage All Trips
                  </Button>
                </div>
                <ResponsiveTable
                  rows={todaysTrips}
                  rowKey={(tr) => tr.id}
                  columns={tripColumns}
                  empty={
                    <EmptyState
                      title="No trips scheduled for today"
                      description="Create a recurring schedule or generate upcoming 30-day trips."
                      action={
                        <Button variant="secondary" onClick={() => setActiveTab('trips')}>
                          Go to Schedules
                        </Button>
                      }
                    />
                  }
                />
              </Card>

              <Card>
                <h3 style={{ marginTop: 0 }}>Recent Passenger Bookings</h3>
                <ResponsiveTable
                  rows={recentBookings}
                  rowKey={(b) => b.id}
                  columns={[
                    {
                      header: 'Passenger',
                      render: (b) => (
                        <div>
                          <div style={{ fontWeight: 700 }}>{b.passengerName}</div>
                          <div className="ui-muted">{b.passengerPhoneMasked}</div>
                        </div>
                      ),
                    },
                    {
                      header: 'Ticket Code',
                      render: (b) => (
                        <span className="ui-tabular" style={{ fontWeight: 700 }}>
                          {b.ticketCode}
                        </span>
                      ),
                    },
                    {
                      header: 'Route & Stops',
                      render: (b) => (
                        <div>
                          <div>{b.routeName}</div>
                          <div className="ui-muted">
                            {b.boardingStopName} → {b.alightingStopName}
                          </div>
                        </div>
                      ),
                    },
                    {
                      header: 'Seats / Fare',
                      render: (b) => (
                        <div>
                          <span className="ui-tabular" style={{ fontWeight: 700 }}>
                            {formatInrIndian(b.amountPaise)}
                          </span>
                          <div className="ui-muted">{b.seatsCount} seat(s)</div>
                        </div>
                      ),
                    },
                    {
                      header: 'Status',
                      render: (b) => (
                        <StatusChip status={b.status} label={plainBookingStatus(b.status)} />
                      ),
                    },
                  ]}
                  empty={
                    <EmptyState
                      title="No bookings yet"
                      description="Bookings made via search or bus QR stickers will appear here."
                    />
                  }
                />
              </Card>
            </>
          )}

          {activeTab === 'trips' && (
            <>
              <Card>
                <h3 style={{ marginTop: 0 }}>Create Recurring Daily Schedule</h3>
                <form onSubmit={(e) => void handleCreateSchedule(e)}>
                  <div className="ui-grid-form">
                    <SelectField
                      label="Route"
                      value={schedRouteId}
                      onChange={(e) => setSchedRouteId(e.target.value)}
                      required
                    >
                      <option value="">-- Select route --</option>
                      {routes.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </SelectField>
                    <SelectField
                      label="Bus"
                      value={schedBusId}
                      onChange={(e) => setSchedBusId(e.target.value)}
                      required
                    >
                      <option value="">-- Select bus --</option>
                      {buses.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.regNo} ({b.name})
                        </option>
                      ))}
                    </SelectField>
                    <TextField
                      label="Departure Time (IST)"
                      type="time"
                      value={schedTime}
                      onChange={(e) => setSchedTime(e.target.value)}
                      required
                    />
                    <TextField
                      label="Base Full-Route Fare (₹)"
                      type="number"
                      min="0"
                      value={schedFareRupees}
                      onChange={(e) => setSchedFareRupees(e.target.value)}
                      required
                    />
                    <TextField
                      label="Active From"
                      type="date"
                      value={schedActiveFrom}
                      onChange={(e) => setSchedActiveFrom(e.target.value)}
                      required
                    />
                  </div>
                  <Button type="submit">Create Daily Schedule</Button>
                </form>

                <div style={{ marginTop: 'var(--space-4)' }}>
                  <ResponsiveTable
                    rows={schedules}
                    rowKey={(s) => s.id}
                    columns={[
                      { header: 'Route', render: (s) => <strong>{s.routeName}</strong> },
                      { header: 'Bus', render: (s) => s.busRegNo },
                      { header: 'IST Departure', render: (s) => s.departureTime },
                      { header: 'Base Fare', render: (s) => formatInrIndian(s.farePaise) },
                      {
                        header: 'Status',
                        render: (s) => (
                          <Badge tone={s.status === 'active' ? 'success' : 'neutral'}>
                            {s.status}
                          </Badge>
                        ),
                      },
                    ]}
                    empty={
                      <EmptyState
                        title="No recurring schedules"
                        description="Add a route and bus first, then create a daily schedule above."
                      />
                    }
                  />
                </div>
              </Card>

              <Card>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 'var(--space-2)',
                    flexWrap: 'wrap',
                    marginBottom: 'var(--space-3)',
                  }}
                >
                  <h3 style={{ margin: 0 }}>Upcoming Generated Trips ({trips.length})</h3>
                  <Button variant="secondary" onClick={() => void handleGenerateTrips()}>
                    Generate 30-Day Trips
                  </Button>
                </div>
                <ResponsiveTable
                  rows={trips}
                  rowKey={(tr) => tr.id}
                  columns={tripColumns}
                  empty={
                    <EmptyState
                      title="No upcoming trips generated"
                      description="Click Generate 30-Day Trips after creating your schedule."
                    />
                  }
                />
              </Card>
            </>
          )}

          {activeTab === 'routes' && (
            <>
              <Card>
                <h3 style={{ marginTop: 0 }}>Add Stop</h3>
                <form onSubmit={(e) => void handleAddStop(e)}>
                  <div className="ui-grid-form">
                    <TextField
                      label="Stop Name"
                      value={stopName}
                      onChange={(e) => setStopName(e.target.value)}
                      placeholder="e.g. Thrissur"
                      required
                    />
                    <TextField
                      label="Latitude"
                      value={stopLat}
                      onChange={(e) => setStopLat(e.target.value)}
                      required
                    />
                    <TextField
                      label="Longitude"
                      value={stopLng}
                      onChange={(e) => setStopLng(e.target.value)}
                      required
                    />
                  </div>
                  <Button type="submit">Add Stop</Button>
                </form>
              </Card>

              <Card>
                <h3 style={{ marginTop: 0 }}>Create Route & Stop-to-Stop Fares</h3>
                <form onSubmit={(e) => void handleCreateRoute(e)}>
                  <div className="ui-grid-form">
                    <TextField
                      label="Route Name"
                      value={routeName}
                      onChange={(e) => setRouteName(e.target.value)}
                      placeholder="e.g. Thrissur - Ernakulam"
                      required
                    />
                    <TextField
                      label="Route Min Charge (₹, optional)"
                      type="number"
                      min="0"
                      placeholder={String((operator?.minFarePaise ?? 10000) / 100)}
                      value={routeMinRupees}
                      onChange={(e) => setRouteMinRupees(e.target.value)}
                    />
                    <SelectField
                      label="Append Stop to Route"
                      value=""
                      onChange={(e) => addStopToBuilder(e.target.value)}
                    >
                      <option value="">-- Choose stop --</option>
                      {stops.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </SelectField>
                  </div>

                  {selectedStops.length > 0 && (
                    <div style={{ marginBottom: 'var(--space-3)' }}>
                      <div style={{ fontWeight: 700, marginBottom: 'var(--space-2)' }}>
                        Ordered Route Stops
                      </div>
                      <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
                        {selectedStops.map((item, idx) => (
                          <div
                            key={item.stopId}
                            style={{
                              display: 'flex',
                              gap: 'var(--space-2)',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                            }}
                          >
                            <span style={{ fontWeight: 600, minWidth: '160px' }}>
                              {idx + 1}. {stopNameById.get(item.stopId) ?? item.stopId}
                            </span>
                            <input
                              type="number"
                              min="0"
                              aria-label={`Offset minutes for ${stopNameById.get(item.stopId) ?? 'stop'}`}
                              className="ui-input"
                              style={{ width: '96px' }}
                              value={item.offsetMinutesFromStart}
                              onChange={(e) => {
                                const next = [...selectedStops];
                                next[idx] = {
                                  stopId: item.stopId,
                                  offsetMinutesFromStart: Number(e.target.value),
                                };
                                setSelectedStops(next);
                              }}
                            />
                            <span className="ui-muted">min</span>
                            <Button
                              variant="ghost"
                              onClick={() =>
                                setSelectedStops(
                                  selectedStops.filter((s) => s.stopId !== item.stopId),
                                )
                              }
                            >
                              Remove
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {selectedStops.length >= 2 && (
                    <div style={{ marginBottom: 'var(--space-3)' }}>
                      <div style={{ fontWeight: 700, marginBottom: 'var(--space-2)' }}>
                        Stop-to-Stop Fares (₹, min ₹
                        {routeMinRupees || (operator ? operator.minFarePaise / 100 : 100)})
                      </div>
                      <div className="ui-grid-form">
                        {selectedStops.flatMap((from, i) =>
                          selectedStops.slice(i + 1).map((to) => {
                            const key = `${from.stopId}:${to.stopId}`;
                            return (
                              <TextField
                                key={key}
                                label={`${stopNameById.get(from.stopId) ?? ''} → ${stopNameById.get(to.stopId) ?? ''} (₹)`}
                                type="number"
                                min="0"
                                placeholder={String((operator?.minFarePaise ?? 10000) / 100)}
                                value={fareMatrixRupees[key] ?? ''}
                                onChange={(e) =>
                                  setFareMatrixRupees({
                                    ...fareMatrixRupees,
                                    [key]: e.target.value,
                                  })
                                }
                              />
                            );
                          }),
                        )}
                      </div>
                    </div>
                  )}

                  <Button type="submit" disabled={selectedStops.length < 2}>
                    Save Route & Fares
                  </Button>
                </form>
              </Card>

              <Card>
                <h3 style={{ marginTop: 0 }}>Existing Routes ({routes.length})</h3>
                {routes.length === 0 ? (
                  <EmptyState
                    title="No routes configured"
                    description="Add stops first, then link them with stop-to-stop fares above."
                  />
                ) : (
                  <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
                    {routes.map((r) => (
                      <Card key={r.id} subtle>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: 'var(--space-2)',
                            flexWrap: 'wrap',
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 700 }}>{r.name}</div>
                            <div className="ui-muted">{r.stops.map((s) => s.name).join(' → ')}</div>
                            <div className="ui-muted">
                              {r.stopFares.length} stop fares configured · Min:{' '}
                              {formatInrIndian(r.minFarePaise ?? operator?.minFarePaise ?? 10000)}
                            </div>
                          </div>
                          <Badge tone={r.status === 'active' ? 'success' : 'neutral'}>
                            {r.status}
                          </Badge>
                        </div>
                      </Card>
                    ))}
                  </div>
                )}
              </Card>
            </>
          )}

          {activeTab === 'fleet' && (
            <>
              <Card>
                <h3 style={{ marginTop: 0 }}>Fleet Buses</h3>
                <form onSubmit={(e) => void handleCreateBus(e)}>
                  <div className="ui-grid-form">
                    <TextField
                      label="Reg No"
                      value={busRegNo}
                      onChange={(e) => setBusRegNo(e.target.value)}
                      placeholder="KL08AB1234"
                      required
                    />
                    <TextField
                      label="Bus Name"
                      value={busName}
                      onChange={(e) => setBusName(e.target.value)}
                      placeholder="Cruiser AC"
                      required
                    />
                    <TextField
                      label="Seats Total"
                      type="number"
                      min="1"
                      max="200"
                      value={busSeats}
                      onChange={(e) => setBusSeats(e.target.value)}
                      required
                    />
                  </div>
                  <Button type="submit">Add Bus</Button>
                </form>
                <div style={{ marginTop: 'var(--space-4)' }}>
                  <ResponsiveTable
                    rows={buses}
                    rowKey={(b) => b.id}
                    columns={[
                      { header: 'Reg No', render: (b) => <strong>{b.regNo}</strong> },
                      { header: 'Name', render: (b) => b.name },
                      { header: 'Seats', render: (b) => b.seatsTotal },
                      {
                        header: 'Status',
                        render: (b) => (
                          <Badge tone={b.status === 'active' ? 'success' : 'neutral'}>
                            {b.status}
                          </Badge>
                        ),
                      },
                    ]}
                    empty={
                      <EmptyState
                        title="No buses in fleet"
                        description="Register your first bus above to start scheduling trips."
                      />
                    }
                  />
                </div>
              </Card>

              <Card>
                <h3 style={{ marginTop: 0 }}>Add Driver</h3>
                <form onSubmit={(e) => void handleCreateDriver(e)}>
                  <div className="ui-grid-form">
                    <TextField
                      label="Driver Name"
                      value={driverName}
                      onChange={(e) => setDriverName(e.target.value)}
                      required
                    />
                    <PhoneField
                      label="Driver Phone"
                      value={driverPhoneDigits}
                      onChangeDigits={setDriverPhoneDigits}
                      required
                    />
                    <TextField
                      label="Password"
                      type="password"
                      value={driverPassword}
                      onChange={(e) => setDriverPassword(e.target.value)}
                      required
                    />
                  </div>
                  <Button type="submit">Add Driver</Button>
                </form>
              </Card>

              <Card>
                <h3 style={{ marginTop: 0 }}>Assign Driver to Bus</h3>
                <form onSubmit={(e) => void handleAssignDriver(e)}>
                  <div className="ui-grid-form">
                    <SelectField
                      label="Driver"
                      value={assignDriverId}
                      onChange={(e) => setAssignDriverId(e.target.value)}
                      required
                    >
                      <option value="">-- Select driver --</option>
                      {drivers.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name ?? d.phone}
                        </option>
                      ))}
                    </SelectField>
                    <SelectField
                      label="Bus"
                      value={assignBusId}
                      onChange={(e) => setAssignBusId(e.target.value)}
                      required
                    >
                      <option value="">-- Select bus --</option>
                      {buses.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.regNo} ({b.name})
                        </option>
                      ))}
                    </SelectField>
                  </div>
                  <Button type="submit">Assign Driver</Button>
                </form>
                {assignments.length > 0 && (
                  <div style={{ marginTop: 'var(--space-3)' }}>
                    {assignments.map((a) => (
                      <div key={a.id} className="ui-muted">
                        {a.driverName ?? 'Driver'} → {a.busRegNo} (from{' '}
                        {formatDateShort(a.activeFrom.slice(0, 10))})
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </>
          )}

          {activeTab === 'qr' && (
            <>
              <Card>
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                  <TicketCheck size={20} aria-hidden="true" color="var(--color-primary)" />
                  <h3 style={{ margin: 0 }}>Conductor Ticket Verification</h3>
                </div>
                <p className="ui-muted" style={{ marginTop: 'var(--space-1)' }}>
                  Enter the passenger&apos;s boarding code (e.g. TKT-ABCD-1234) or paste a scanned
                  QR link.
                </p>
                <form onSubmit={(e) => void handleVerifyTicket(e)}>
                  <div className="ui-grid-form">
                    <TextField
                      label="Ticket Code or Scanned QR Value"
                      value={verifyCode}
                      onChange={(e) => setVerifyCode(e.target.value)}
                      placeholder="TKT-XXXX-YYYY"
                      required
                    />
                  </div>
                  <Button type="submit">Verify Boarding Pass</Button>
                </form>

                {verifyError && (
                  <div style={{ marginTop: 'var(--space-3)' }}>
                    <Banner tone="danger" title="Ticket verification failed">
                      {verifyError}
                    </Banner>
                  </div>
                )}

                {verifiedTicket && (
                  <div style={{ marginTop: 'var(--space-3)' }}>
                    <Banner
                      tone={verifiedTicket.validForBoarding ? 'success' : 'danger'}
                      title={
                        verifiedTicket.validForBoarding
                          ? `VALID FOR BOARDING · ${verifiedTicket.ticketCode}`
                          : `NOT VALID (${plainBookingStatus(verifiedTicket.status).toUpperCase()}) · ${verifiedTicket.ticketCode}`
                      }
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 'var(--space-3)',
                          flexWrap: 'wrap',
                        }}
                      >
                        <div>
                          <div>
                            <strong>{verifiedTicket.passengerName}</strong> (
                            {verifiedTicket.passengerPhoneMasked}) · {verifiedTicket.seatsCount}{' '}
                            seat(s) · <strong>{formatInrIndian(verifiedTicket.amountPaise)}</strong>
                          </div>
                          <div>
                            {verifiedTicket.routeName} · Bus {verifiedTicket.busRegNo} ·{' '}
                            {formatDateShort(verifiedTicket.serviceDate)}
                          </div>
                          <div>
                            {verifiedTicket.boardingStopName} → {verifiedTicket.alightingStopName}
                          </div>
                        </div>
                        {verifiedTicket.validForBoarding && (
                          <ConductorStampSvg label={verifiedTicket.ticketCode} />
                        )}
                      </div>
                    </Banner>
                  </div>
                )}
              </Card>

              <Card>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 'var(--space-2)',
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                      <QrCode size={18} aria-hidden="true" color="var(--color-primary)" />
                      <h3 style={{ margin: 0 }}>Bus & Route QR Stickers</h3>
                    </div>
                    <div className="ui-muted">
                      Print and paste stickers inside buses or at stops. Rotating invalidates the
                      previous sticker immediately.
                    </div>
                  </div>
                  {typeof window !== 'undefined' && (
                    <Button variant="secondary" onClick={() => window.print()}>
                      <Printer size={16} aria-hidden="true" />
                      <span>Print QR Posters</span>
                    </Button>
                  )}
                </div>

                <div
                  style={{ marginTop: 'var(--space-3)', display: 'grid', gap: 'var(--space-3)' }}
                >
                  {buses.map((bus) => {
                    const tokenItem = qrTokens.find(
                      (q) => q.targetType === 'bus' && q.busId === bus.id && q.qrPath,
                    );
                    const fullUrl =
                      tokenItem?.qrPath && typeof window !== 'undefined'
                        ? `${window.location.origin}${tokenItem.qrPath}`
                        : (tokenItem?.qrPath ?? '');
                    return (
                      <Card key={bus.id} subtle>
                        <div
                          style={{
                            display: 'flex',
                            gap: 'var(--space-4)',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                          }}
                        >
                          {fullUrl ? (
                            <div
                              dangerouslySetInnerHTML={{ __html: renderQrSvg(fullUrl, 160) }}
                              aria-label={`QR sticker for ${bus.regNo}`}
                            />
                          ) : (
                            <div className="ui-muted">No active QR yet.</div>
                          )}
                          <div style={{ flex: 1, minWidth: '200px' }}>
                            <div style={{ fontWeight: 700 }}>
                              Bus {bus.regNo} ({bus.name})
                            </div>
                            {tokenItem?.qrPath && (
                              <div className="ui-muted" style={{ wordBreak: 'break-all' }}>
                                Scan URL:{' '}
                                <a href={tokenItem.qrPath} target="_blank" rel="noreferrer">
                                  {fullUrl}
                                </a>
                              </div>
                            )}
                            <div style={{ marginTop: 'var(--space-2)' }}>
                              <Button
                                variant="secondary"
                                onClick={() =>
                                  setRotateTarget({
                                    targetType: 'bus',
                                    id: bus.id,
                                    label: `Bus ${bus.regNo}`,
                                  })
                                }
                              >
                                {tokenItem ? 'Rotate Bus QR' : 'Issue Bus QR'}
                              </Button>
                            </div>
                          </div>
                        </div>
                      </Card>
                    );
                  })}

                  {routes.map((route) => {
                    const tokenItem = qrTokens.find(
                      (q) => q.targetType === 'route' && q.routeId === route.id && q.qrPath,
                    );
                    const fullUrl =
                      tokenItem?.qrPath && typeof window !== 'undefined'
                        ? `${window.location.origin}${tokenItem.qrPath}`
                        : (tokenItem?.qrPath ?? '');
                    return (
                      <Card key={route.id} subtle>
                        <div
                          style={{
                            display: 'flex',
                            gap: 'var(--space-4)',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                          }}
                        >
                          {fullUrl ? (
                            <div
                              dangerouslySetInnerHTML={{ __html: renderQrSvg(fullUrl, 160) }}
                              aria-label={`QR sticker for route ${route.name}`}
                            />
                          ) : (
                            <div className="ui-muted">No route QR yet (optional).</div>
                          )}
                          <div style={{ flex: 1, minWidth: '200px' }}>
                            <div style={{ fontWeight: 700 }}>Route: {route.name}</div>
                            {tokenItem?.qrPath && (
                              <div className="ui-muted" style={{ wordBreak: 'break-all' }}>
                                Scan URL:{' '}
                                <a href={tokenItem.qrPath} target="_blank" rel="noreferrer">
                                  {fullUrl}
                                </a>
                              </div>
                            )}
                            <div style={{ marginTop: 'var(--space-2)' }}>
                              <Button
                                variant="secondary"
                                onClick={() =>
                                  setRotateTarget({
                                    targetType: 'route',
                                    id: route.id,
                                    label: `Route ${route.name}`,
                                  })
                                }
                              >
                                {tokenItem ? 'Rotate Route QR' : 'Issue Route QR'}
                              </Button>
                            </div>
                          </div>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              </Card>
            </>
          )}

          {activeTab === 'map' && (
            <Card>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 'var(--space-3)',
                  flexWrap: 'wrap',
                  gap: 'var(--space-2)',
                }}
              >
                <div>
                  <h3 style={{ margin: 0 }}>Live Fleet Map (Read-Only)</h3>
                  <div className="ui-muted">Active in-progress buses: {fleetActive.length}</div>
                </div>
                <Button
                  variant="secondary"
                  onClick={() => void loadFleet().catch((err: Error) => setError(err.message))}
                >
                  Refresh Positions
                </Button>
              </div>
              <MapView
                height="420px"
                buses={fleetActive
                  .filter((f) => f.latestLocation !== null)
                  .map((f) => ({
                    id: f.tripId,
                    label: `${f.busRegNo} — ${f.routeName}`,
                    lat: f.latestLocation!.lat,
                    lng: f.latestLocation!.lng,
                    heading: f.latestLocation!.heading,
                  }))}
              />
            </Card>
          )}

          {activeTab === 'payouts' && (
            <>
              <Card>
                <h3 style={{ marginTop: 0 }}>Payouts & Pending Balance</h3>
                {payoutOverview ? (
                  <>
                    <Banner tone="info" title="Settlement Overview">
                      Pending unsettled net:{' '}
                      <strong className="ui-tabular">
                        {formatInrIndian(payoutOverview.pendingSummary.netPaise)}
                      </strong>{' '}
                      · Next scheduled payout:{' '}
                      <strong>{formatDateShort(payoutOverview.nextPayoutDate)}</strong>
                    </Banner>
                    <div style={{ marginTop: 'var(--space-3)' }}>
                      <ResponsiveTable
                        rows={payoutOverview.items}
                        rowKey={(p) => p.id}
                        columns={[
                          {
                            header: 'Period',
                            render: (p) => `${p.periodStart} → ${p.periodEnd}`,
                          },
                          { header: 'Gross', render: (p) => formatInrIndian(p.grossPaise) },
                          {
                            header: 'Refunds',
                            render: (p) => `-${formatInrIndian(p.refundsPaise)}`,
                          },
                          {
                            header: 'Commission',
                            render: (p) => `-${formatInrIndian(p.commissionPaise)}`,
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
                              <Badge
                                tone={
                                  p.status === 'paid'
                                    ? 'success'
                                    : p.status === 'failed'
                                      ? 'danger'
                                      : 'info'
                                }
                              >
                                {p.status}
                                {p.bankReference ? ` (${p.bankReference})` : ''}
                              </Badge>
                            ),
                          },
                          {
                            header: 'Statement',
                            render: (p) => (
                              <Button
                                variant="secondary"
                                onClick={() => {
                                  const tok = getAccessToken();
                                  void fetch(`/operator/payouts/${p.id}/statement.csv`, {
                                    headers: tok ? { authorization: `Bearer ${tok}` } : {},
                                  })
                                    .then((r) => r.blob())
                                    .then((blob) => {
                                      const u = URL.createObjectURL(blob);
                                      const a = document.createElement('a');
                                      a.href = u;
                                      a.download = `payout-${p.id}.csv`;
                                      a.click();
                                      URL.revokeObjectURL(u);
                                    });
                                }}
                              >
                                Download CSV
                              </Button>
                            ),
                          },
                        ]}
                        empty={
                          <EmptyState
                            title="No payouts issued yet"
                            description="Completed trips accrue in your pending balance until the weekly settlement run."
                          />
                        }
                      />
                    </div>
                  </>
                ) : (
                  <Skeleton variant="card" />
                )}
              </Card>

              <Card>
                <h3 style={{ marginTop: 0 }}>Default Cancellation & Refund Policy</h3>
                <form onSubmit={(e) => void handleCreatePolicy(e)}>
                  <div className="ui-grid-form">
                    <TextField
                      label="Policy Name"
                      value={policyName}
                      onChange={(e) => setPolicyName(e.target.value)}
                      required
                    />
                    <TextField
                      label="Rules (hoursBefore:percent, descending, ending in 0)"
                      value={policyRulesText}
                      onChange={(e) => setPolicyRulesText(e.target.value)}
                      required
                    />
                  </div>
                  <Button type="submit">Save as Default Policy</Button>
                </form>
                {policies.length > 0 && (
                  <div
                    style={{ marginTop: 'var(--space-3)', display: 'grid', gap: 'var(--space-2)' }}
                  >
                    {policies.map((p) => (
                      <div key={p.id}>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 'var(--space-2)',
                            marginBottom: 'var(--space-1)',
                          }}
                        >
                          <strong>{p.name}</strong>
                          {p.isDefault && <Badge tone="success">Default</Badge>}
                        </div>
                        <RefundPolicyTable policy={{ name: p.name, rules: p.rules }} />
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </>
          )}
        </>
      )}

      <ConfirmDialog
        open={Boolean(cancelTripTarget)}
        title={`Cancel trip on ${cancelTripTarget?.serviceDate ?? ''}?`}
        description={
          cancelTripTarget
            ? `Cancelling ${cancelTripTarget.routeName} (${cancelTripTarget.busRegNo}) will automatically issue a 100% refund for ${cancelTripTarget.seatsTotal - cancelTripTarget.seatsAvailable} booked seat(s).`
            : ''
        }
        confirmLabel="Yes, Cancel Trip (100% Refund)"
        danger
        busy={cancelBusy}
        onCancel={() => setCancelTripTarget(null)}
        onConfirm={() => void confirmCancelTrip()}
      />

      <ConfirmDialog
        open={Boolean(rotateTarget)}
        title={`Issue / Rotate QR for ${rotateTarget?.label ?? ''}?`}
        description="Rotating immediately disables the previous printed QR sticker so old links stop working."
        confirmLabel="Rotate QR Sticker"
        danger
        busy={rotateBusy}
        onCancel={() => setRotateTarget(null)}
        onConfirm={() => void confirmRotateQr()}
      />
    </section>
  );
}
