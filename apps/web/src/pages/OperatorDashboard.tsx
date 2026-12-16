import { formatPaiseToInr, type AuthUser, type RefundRule } from '@bus-booking/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest, getAccessToken, setAccessToken } from '../api';
import { MapView } from '../components/MapView';
import { renderQrSvg } from '../lib/qr-svg';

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

type TabKey =
  'routes' | 'buses' | 'drivers' | 'schedules' | 'refunds' | 'trips' | 'qr' | 'fleet' | 'payouts';

export function OperatorDashboard() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [operator, setOperator] = useState<OperatorProfile | null>(null);
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [activeTab, setActiveTab] = useState<TabKey>('routes');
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
  const [driverPhone, setDriverPhone] = useState('');
  const [driverPassword, setDriverPassword] = useState('');
  const [assignDriverId, setAssignDriverId] = useState('');
  const [assignBusId, setAssignBusId] = useState('');

  // Schedule form
  const [schedRouteId, setSchedRouteId] = useState('');
  const [schedBusId, setSchedBusId] = useState('');
  const [schedTime, setSchedTime] = useState('07:00');
  const [schedFareRupees, setSchedFareRupees] = useState('150');
  const [schedActiveFrom, setSchedActiveFrom] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );

  // Refund policy form
  const [policyName, setPolicyName] = useState('Standard Policy');
  const [policyRulesText, setPolicyRulesText] = useState('24:90,6:50,0:0');

  // Trip cancel confirmation
  const [cancelTripTarget, setCancelTripTarget] = useState<OperatorTripItem | null>(null);

  // QR stickers & conductor ticket verification
  const [qrTokens, setQrTokens] = useState<QrTokenItem[]>([]);
  const [verifyCode, setVerifyCode] = useState('');
  const [verifiedTicket, setVerifiedTicket] = useState<VerifiedTicket | null>(null);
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
  }, []);

  useEffect(() => {
    if (user) {
      void loadAll().catch((err: Error) => setError(err.message));
    }
  }, [user, loadAll]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ accessToken: string; user: AuthUser }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ phone, password }),
      });
      setAccessToken(res.accessToken);
      setUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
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
        body: JSON.stringify({ name: driverName, phone: driverPhone, password: driverPassword }),
      });
      setDriverName('');
      setDriverPhone('');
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

  async function handleRotateQr(targetType: 'bus' | 'route', id: string) {
    setError(null);
    setNotice(null);
    try {
      const endpoint =
        targetType === 'bus'
          ? `/operator/buses/${id}/qr/rotate`
          : `/operator/routes/${id}/qr/rotate`;
      await apiRequest(endpoint, { method: 'POST', body: JSON.stringify({}) });
      setNotice(`Rotated QR code for ${targetType}. Old QR stickers are now invalid.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rotate QR code');
    }
  }

  async function handleVerifyTicket(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setVerifiedTicket(null);
    try {
      const res = await apiRequest<{ ticket: VerifiedTicket }>(
        `/operator/tickets/verify?code=${encodeURIComponent(verifyCode.trim())}`,
      );
      setVerifiedTicket(res.ticket);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ticket not found');
    }
  }

  if (!user) {
    return (
      <section className="card">
        <h2>Operator Admin Login</h2>
        {error && <div className="alert alert-error">{error}</div>}
        <form onSubmit={(e) => void handleLogin(e)}>
          <div className="form-grid">
            <label>
              Phone
              <input
                type="tel"
                placeholder="+919111111111"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
              />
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
            Sign in
          </button>
        </form>
      </section>
    );
  }

  const stopNameById = new Map(stops.map((s) => [s.id, s.name]));

  return (
    <section>
      <div className="card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.5rem',
          }}
        >
          <div>
            <strong>{operator?.name ?? 'Operator Dashboard'}</strong>
            {operator && (
              <div className="muted">
                Min Fare: {formatPaiseToInr(operator.minFarePaise)} | Commission:{' '}
                {(operator.commissionBps / 100).toFixed(1)}% | Gateway Fee:{' '}
                {operator.gatewayFeeBearer}
              </div>
            )}
          </div>
          <button className="btn btn-secondary btn-small" onClick={() => void handleLogout()}>
            Logout
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      <div className="tabs">
        {(
          [
            ['routes', 'Routes, Stops & Fares'],
            ['buses', 'Buses'],
            ['drivers', 'Drivers'],
            ['schedules', 'Schedules'],
            ['refunds', 'Refund Policy'],
            ['trips', 'Upcoming Trips'],
            ['qr', 'QR & Verify'],
            ['fleet', 'Live Fleet Map'],
            ['payouts', 'Payouts'],
          ] as Array<[TabKey, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`tab-btn ${activeTab === key ? 'active' : ''}`}
            onClick={() => {
              setActiveTab(key);
              if (key === 'fleet') void loadFleet().catch((err: Error) => setError(err.message));
              if (key === 'payouts')
                void loadPayouts().catch((err: Error) => setError(err.message));
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'routes' && (
        <>
          <div className="card">
            <h3>Add Stop</h3>
            <form onSubmit={(e) => void handleAddStop(e)}>
              <div className="form-grid">
                <label>
                  Stop Name
                  <input
                    value={stopName}
                    onChange={(e) => setStopName(e.target.value)}
                    placeholder="e.g. Thrissur"
                    required
                  />
                </label>
                <label>
                  Latitude
                  <input value={stopLat} onChange={(e) => setStopLat(e.target.value)} required />
                </label>
                <label>
                  Longitude
                  <input value={stopLng} onChange={(e) => setStopLng(e.target.value)} required />
                </label>
              </div>
              <button className="btn" type="submit">
                Add Stop
              </button>
            </form>
          </div>

          <div className="card">
            <h3>Create Route & Stop-to-Stop Fares</h3>
            <form onSubmit={(e) => void handleCreateRoute(e)}>
              <div className="form-grid">
                <label>
                  Route Name
                  <input
                    value={routeName}
                    onChange={(e) => setRouteName(e.target.value)}
                    placeholder="e.g. Thrissur - Ernakulam"
                    required
                  />
                </label>
                <label>
                  Route Min Charge (₹, optional)
                  <input
                    type="number"
                    min="0"
                    placeholder={String((operator?.minFarePaise ?? 10000) / 100)}
                    value={routeMinRupees}
                    onChange={(e) => setRouteMinRupees(e.target.value)}
                  />
                </label>
                <label>
                  Append Stop to Route
                  <select value="" onChange={(e) => addStopToBuilder(e.target.value)}>
                    <option value="">-- Choose stop --</option>
                    {stops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {selectedStops.length > 0 && (
                <div style={{ marginBottom: '0.75rem' }}>
                  <strong>Ordered Route Stops</strong>
                  {selectedStops.map((item, idx) => (
                    <div
                      key={item.stopId}
                      style={{
                        display: 'flex',
                        gap: '0.5rem',
                        alignItems: 'center',
                        marginTop: '0.4rem',
                      }}
                    >
                      <span>
                        {idx + 1}. {stopNameById.get(item.stopId) ?? item.stopId}
                      </span>
                      <input
                        type="number"
                        min="0"
                        style={{ width: '90px' }}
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
                      <span className="muted">min</span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        onClick={() =>
                          setSelectedStops(selectedStops.filter((s) => s.stopId !== item.stopId))
                        }
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {selectedStops.length >= 2 && (
                <div style={{ marginBottom: '0.75rem' }}>
                  <strong>
                    Stop-to-Stop Fares (₹, min ₹
                    {routeMinRupees || (operator ? operator.minFarePaise / 100 : 100)})
                  </strong>
                  <div className="form-grid" style={{ marginTop: '0.4rem' }}>
                    {selectedStops.flatMap((from, i) =>
                      selectedStops.slice(i + 1).map((to) => {
                        const key = `${from.stopId}:${to.stopId}`;
                        return (
                          <label key={key}>
                            {stopNameById.get(from.stopId)} → {stopNameById.get(to.stopId)} (₹)
                            <input
                              type="number"
                              min="0"
                              placeholder={String((operator?.minFarePaise ?? 10000) / 100)}
                              value={fareMatrixRupees[key] ?? ''}
                              onChange={(e) =>
                                setFareMatrixRupees({ ...fareMatrixRupees, [key]: e.target.value })
                              }
                            />
                          </label>
                        );
                      }),
                    )}
                  </div>
                </div>
              )}

              <button className="btn" type="submit" disabled={selectedStops.length < 2}>
                Save Route & Fares
              </button>
            </form>
          </div>

          <div className="card">
            <h3>Existing Routes ({routes.length})</h3>
            {routes.map((r) => (
              <div key={r.id} style={{ padding: '0.5rem 0', borderBottom: '1px solid #e2e8f0' }}>
                <strong>{r.name}</strong> ({r.status}) — {r.stops.map((s) => s.name).join(' → ')}
                <div className="muted">
                  Stop-pair fares: {r.stopFares.length} configured | Min:{' '}
                  {formatPaiseToInr(r.minFarePaise ?? operator?.minFarePaise ?? 10000)}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {activeTab === 'buses' && (
        <div className="card">
          <h3>Fleet Buses</h3>
          <form onSubmit={(e) => void handleCreateBus(e)}>
            <div className="form-grid">
              <label>
                Reg No
                <input
                  value={busRegNo}
                  onChange={(e) => setBusRegNo(e.target.value)}
                  placeholder="KL08AB1234"
                  required
                />
              </label>
              <label>
                Bus Name
                <input
                  value={busName}
                  onChange={(e) => setBusName(e.target.value)}
                  placeholder="Cruiser AC"
                  required
                />
              </label>
              <label>
                Seats Total
                <input
                  type="number"
                  min="1"
                  max="200"
                  value={busSeats}
                  onChange={(e) => setBusSeats(e.target.value)}
                  required
                />
              </label>
            </div>
            <button className="btn" type="submit">
              Add Bus
            </button>
          </form>
          <div className="table-scroll" style={{ marginTop: '1rem' }}>
            <table>
              <thead>
                <tr>
                  <th>Reg No</th>
                  <th>Name</th>
                  <th>Seats</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {buses.map((b) => (
                  <tr key={b.id}>
                    <td>{b.regNo}</td>
                    <td>{b.name}</td>
                    <td>{b.seatsTotal}</td>
                    <td>{b.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'drivers' && (
        <>
          <div className="card">
            <h3>Add Driver</h3>
            <form onSubmit={(e) => void handleCreateDriver(e)}>
              <div className="form-grid">
                <label>
                  Name
                  <input
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    required
                  />
                </label>
                <label>
                  Phone
                  <input
                    value={driverPhone}
                    onChange={(e) => setDriverPhone(e.target.value)}
                    placeholder="+919876543210"
                    required
                  />
                </label>
                <label>
                  Password
                  <input
                    type="password"
                    value={driverPassword}
                    onChange={(e) => setDriverPassword(e.target.value)}
                    required
                  />
                </label>
              </div>
              <button className="btn" type="submit">
                Add Driver
              </button>
            </form>
          </div>

          <div className="card">
            <h3>Assign Driver to Bus</h3>
            <form onSubmit={(e) => void handleAssignDriver(e)}>
              <div className="form-grid">
                <label>
                  Driver
                  <select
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
                  </select>
                </label>
                <label>
                  Bus
                  <select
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
                  </select>
                </label>
              </div>
              <button className="btn" type="submit">
                Assign
              </button>
            </form>
            <div style={{ marginTop: '0.75rem' }}>
              {assignments.map((a) => (
                <div key={a.id} className="muted">
                  {a.driverName ?? 'Driver'} → {a.busRegNo} (from {a.activeFrom.slice(0, 10)})
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {activeTab === 'schedules' && (
        <div className="card">
          <h3>Recurring Schedules</h3>
          <form onSubmit={(e) => void handleCreateSchedule(e)}>
            <div className="form-grid">
              <label>
                Route
                <select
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
                </select>
              </label>
              <label>
                Bus
                <select value={schedBusId} onChange={(e) => setSchedBusId(e.target.value)} required>
                  <option value="">-- Select bus --</option>
                  {buses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.regNo}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Departure Time (IST)
                <input
                  type="time"
                  value={schedTime}
                  onChange={(e) => setSchedTime(e.target.value)}
                  required
                />
              </label>
              <label>
                Base Full-Route Fare (₹)
                <input
                  type="number"
                  min="0"
                  value={schedFareRupees}
                  onChange={(e) => setSchedFareRupees(e.target.value)}
                  required
                />
              </label>
              <label>
                Active From
                <input
                  type="date"
                  value={schedActiveFrom}
                  onChange={(e) => setSchedActiveFrom(e.target.value)}
                  required
                />
              </label>
            </div>
            <button className="btn" type="submit">
              Create Daily Schedule
            </button>
          </form>

          <div className="table-scroll" style={{ marginTop: '1rem' }}>
            <table>
              <thead>
                <tr>
                  <th>Route</th>
                  <th>Bus</th>
                  <th>IST Time</th>
                  <th>Base Fare</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {schedules.map((s) => (
                  <tr key={s.id}>
                    <td>{s.routeName}</td>
                    <td>{s.busRegNo}</td>
                    <td>{s.departureTime}</td>
                    <td>{formatPaiseToInr(s.farePaise)}</td>
                    <td>{s.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'refunds' && (
        <div className="card">
          <h3>Refund Policy</h3>
          <form onSubmit={(e) => void handleCreatePolicy(e)}>
            <div className="form-grid">
              <label>
                Policy Name
                <input
                  value={policyName}
                  onChange={(e) => setPolicyName(e.target.value)}
                  required
                />
              </label>
              <label>
                Rules (hoursBefore:percent, descending, ending in 0)
                <input
                  value={policyRulesText}
                  onChange={(e) => setPolicyRulesText(e.target.value)}
                  required
                />
              </label>
            </div>
            <button className="btn" type="submit">
              Save as Default Policy
            </button>
          </form>
          <div style={{ marginTop: '1rem' }}>
            {policies.map((p) => (
              <div key={p.id} style={{ padding: '0.4rem 0' }}>
                <strong>{p.name}</strong> {p.isDefault ? '(Default)' : ''} —{' '}
                {p.rules.map((r) => `${r.minHoursBefore}h: ${r.refundPercent}%`).join(', ')}
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'trips' && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3>Upcoming Generated Trips ({trips.length})</h3>
            <button
              className="btn btn-small"
              type="button"
              onClick={() => void handleGenerateTrips()}
            >
              Generate 30-Day Trips
            </button>
          </div>
          <div className="table-scroll" style={{ marginTop: '0.75rem' }}>
            {cancelTripTarget && (
              <div className="alert alert-error" style={{ marginBottom: '0.75rem' }}>
                <strong>
                  Confirm cancelling {cancelTripTarget.routeName} ({cancelTripTarget.serviceDate})?
                </strong>{' '}
                {cancelTripTarget.seatsTotal - cancelTripTarget.seatsAvailable} booked seat(s) will
                be refunded 100%.
                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() => {
                      setError(null);
                      setNotice(null);
                      void apiRequest<{ cancelledBookingsCount: number }>(
                        `/operator/trips/${cancelTripTarget.id}/cancel`,
                        { method: 'POST', body: JSON.stringify({ reason: 'operator_cancelled' }) },
                      )
                        .then(async (res) => {
                          setCancelTripTarget(null);
                          setNotice(
                            `Trip cancelled; ${res.cancelledBookingsCount} confirmed booking(s) refunded 100%.`,
                          );
                          await loadAll();
                        })
                        .catch((err: Error) => setError(err.message));
                    }}
                  >
                    Yes, Cancel Trip (100% Refund)
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    onClick={() => setCancelTripTarget(null)}
                  >
                    Keep Trip
                  </button>
                </div>
              </div>
            )}
            <table>
              <thead>
                <tr>
                  <th>Date (IST)</th>
                  <th>Route</th>
                  <th>Bus</th>
                  <th>Seats</th>
                  <th>Base Fare</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {trips.map((t) => (
                  <tr key={t.id}>
                    <td>{t.serviceDate}</td>
                    <td>{t.routeName}</td>
                    <td>{t.busRegNo}</td>
                    <td>
                      {t.seatsAvailable}/{t.seatsTotal}
                    </td>
                    <td>{formatPaiseToInr(t.farePaise)}</td>
                    <td>{t.status}</td>
                    <td>
                      {t.status === 'scheduled' && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          onClick={() => setCancelTripTarget(t)}
                        >
                          Cancel Trip
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'qr' && (
        <>
          <div className="card">
            <h3>Conductor Ticket Verification</h3>
            <form onSubmit={(e) => void handleVerifyTicket(e)}>
              <div className="form-grid">
                <label>
                  Ticket Code (e.g. TKT-ABCD-1234 or full QR code)
                  <input
                    value={verifyCode}
                    onChange={(e) => setVerifyCode(e.target.value)}
                    placeholder="Enter ticket code..."
                    required
                  />
                </label>
              </div>
              <button className="btn" type="submit">
                Verify Boarding Pass
              </button>
            </form>
            {verifiedTicket && (
              <div
                className={`alert ${verifiedTicket.validForBoarding ? 'alert-success' : 'alert-error'}`}
                style={{ marginTop: '0.75rem' }}
              >
                <div>
                  <strong>
                    {verifiedTicket.validForBoarding
                      ? 'VALID FOR BOARDING'
                      : `NOT VALID (${verifiedTicket.status.toUpperCase()})`}
                  </strong>{' '}
                  — {verifiedTicket.ticketCode}
                </div>
                <div>
                  Passenger: {verifiedTicket.passengerName} ({verifiedTicket.passengerPhoneMasked})
                  | Seats: {verifiedTicket.seatsCount} | Paid:{' '}
                  {formatPaiseToInr(verifiedTicket.amountPaise)}
                </div>
                <div>
                  {verifiedTicket.routeName} | Bus {verifiedTicket.busRegNo} | Date{' '}
                  {verifiedTicket.serviceDate}
                </div>
                <div>
                  {verifiedTicket.boardingStopName} → {verifiedTicket.alightingStopName}
                </div>
              </div>
            )}
          </div>

          <div className="card">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.5rem',
                flexWrap: 'wrap',
              }}
            >
              <div>
                <h3 style={{ margin: 0 }}>Bus & Route QR Stickers</h3>
                <div className="muted">
                  Print and paste QR stickers inside buses or at stops. Rotating invalidates the old
                  sticker immediately.
                </div>
              </div>
              {typeof window !== 'undefined' && (
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={() => window.print()}
                >
                  Print QR Posters
                </button>
              )}
            </div>

            <div style={{ marginTop: '0.75rem', display: 'grid', gap: '0.75rem' }}>
              {buses.map((bus) => {
                const tokenItem = qrTokens.find(
                  (q) => q.targetType === 'bus' && q.busId === bus.id && q.qrPath,
                );
                const fullUrl =
                  tokenItem?.qrPath && typeof window !== 'undefined'
                    ? `${window.location.origin}${tokenItem.qrPath}`
                    : (tokenItem?.qrPath ?? '');
                return (
                  <div
                    key={bus.id}
                    className="card"
                    style={{
                      display: 'flex',
                      gap: '1rem',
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
                      <div className="muted">No active QR yet — click Rotate / Issue QR.</div>
                    )}
                    <div style={{ flex: 1, minWidth: '200px' }}>
                      <div>
                        <strong>
                          Bus {bus.regNo} ({bus.name})
                        </strong>
                      </div>
                      {tokenItem?.qrPath && (
                        <div className="muted" style={{ wordBreak: 'break-all' }}>
                          Scan URL:{' '}
                          <a href={tokenItem.qrPath} target="_blank" rel="noreferrer">
                            {fullUrl}
                          </a>
                        </div>
                      )}
                      <div style={{ marginTop: '0.5rem' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          onClick={() => void handleRotateQr('bus', bus.id)}
                        >
                          {tokenItem ? 'Rotate Bus QR' : 'Issue Bus QR'}
                        </button>
                      </div>
                    </div>
                  </div>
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
                  <div
                    key={route.id}
                    className="card"
                    style={{
                      display: 'flex',
                      gap: '1rem',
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
                      <div className="muted">No route QR yet (optional).</div>
                    )}
                    <div style={{ flex: 1, minWidth: '200px' }}>
                      <div>
                        <strong>Route: {route.name}</strong>
                      </div>
                      {tokenItem?.qrPath && (
                        <div className="muted" style={{ wordBreak: 'break-all' }}>
                          Scan URL:{' '}
                          <a href={tokenItem.qrPath} target="_blank" rel="noreferrer">
                            {fullUrl}
                          </a>
                        </div>
                      )}
                      <div style={{ marginTop: '0.5rem' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          onClick={() => void handleRotateQr('route', route.id)}
                        >
                          {tokenItem ? 'Rotate Route QR' : 'Issue Route QR'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {activeTab === 'fleet' && (
        <div className="card">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '0.75rem',
              flexWrap: 'wrap',
              gap: '0.5rem',
            }}
          >
            <div>
              <h3 style={{ margin: 0 }}>Live Fleet Map (Read-Only)</h3>
              <div className="muted">Active in-progress buses: {fleetActive.length}</div>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => void loadFleet().catch((err: Error) => setError(err.message))}
            >
              Refresh Positions
            </button>
          </div>
          <MapView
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
        </div>
      )}

      {activeTab === 'payouts' && (
        <div className="card">
          <h3>Payouts & Pending Balance</h3>
          {payoutOverview ? (
            <>
              <p>
                Pending Unsettled Net (pre-tax):{' '}
                <strong>{formatPaiseToInr(payoutOverview.pendingSummary.netPaise)}</strong> | Next
                Scheduled Payout: <strong>{payoutOverview.nextPayoutDate}</strong>
              </p>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Period</th>
                      <th>Gross</th>
                      <th>Refunds</th>
                      <th>Commission</th>
                      <th>Fee</th>
                      <th>Net</th>
                      <th>Status</th>
                      <th>Statement</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payoutOverview.items.map((p) => (
                      <tr key={p.id}>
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
                        <td>
                          <button
                            type="button"
                            className="btn btn-secondary btn-small"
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
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="muted">Loading payout history...</p>
          )}
        </div>
      )}
    </section>
  );
}
