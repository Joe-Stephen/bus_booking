import { TRIP_GENERATION_WINDOW_DAYS } from '@bus-booking/shared';
import { loadEnv } from '../config/env.js';
import { createDb } from '../db/database.js';
import { generateOpaqueToken, hashPassword } from '../lib/crypto.js';
import { toIstDateString } from '../lib/ist.js';
import { AuditRepository } from '../modules/audit/repository.js';
import { AuditService } from '../modules/audit/service.js';
import { OperatorRepository } from '../modules/operator/repository.js';
import { OperatorService } from '../modules/operator/service.js';

async function seedDemo(): Promise<void> {
  const env = loadEnv();
  if (env.NODE_ENV === 'production') {
    throw new Error('seed:demo cannot be executed when NODE_ENV=production');
  }

  const { db, pool } = createDb(env.DATABASE_URL);
  const operatorRepo = new OperatorRepository(db);
  const auditService = new AuditService(new AuditRepository(db));
  const operatorService = new OperatorService({ db, repo: operatorRepo, audit: auditService });

  try {
    let operator = await db
      .selectFrom('operators')
      .select(['id', 'slug'])
      .where('slug', '=', 'malabar-express')
      .executeTakeFirst();

    if (!operator) {
      operator = await db
        .insertInto('operators')
        .values({
          name: 'Malabar Express',
          slug: 'malabar-express',
          commission_bps: env.PLATFORM_DEFAULT_COMMISSION_BPS,
          gateway_fee_bearer: env.DEFAULT_GATEWAY_FEE_BEARER,
          min_fare_paise: String(env.DEFAULT_MIN_FARE_PAISE),
        })
        .returning(['id', 'slug'])
        .executeTakeFirstOrThrow();
    }

    const adminPhone = '+919111111111';
    const existingAdmin = await db
      .selectFrom('users')
      .select(['id'])
      .where('phone', '=', adminPhone)
      .executeTakeFirst();

    let adminUserId = existingAdmin?.id;
    if (!adminUserId) {
      const pwHash = await hashPassword(process.env['SEED_DEMO_ADMIN_PASSWORD'] ?? 'DemoAdmin123!');
      const createdAdmin = await db
        .insertInto('users')
        .values({
          phone: adminPhone,
          name: 'Malabar Demo Admin',
          password_hash: pwHash,
          role: 'operator_admin',
          operator_id: operator.id,
        })
        .returning(['id'])
        .executeTakeFirstOrThrow();
      adminUserId = createdAdmin.id;
    }

    const driverPhone = '+919111111112';
    let driver = await db
      .selectFrom('users')
      .select(['id'])
      .where('phone', '=', driverPhone)
      .executeTakeFirst();

    if (!driver) {
      const driverPwHash = await hashPassword(
        process.env['SEED_DEMO_DRIVER_PASSWORD'] ?? 'DemoDriver123!',
      );
      driver = await db
        .insertInto('users')
        .values({
          phone: driverPhone,
          name: 'Raju Driver',
          password_hash: driverPwHash,
          role: 'driver',
          operator_id: operator.id,
        })
        .returning(['id'])
        .executeTakeFirstOrThrow();
    }

    const existingPolicies = await operatorService.listRefundPolicies(operator.id);
    if (existingPolicies.length === 0) {
      await operatorService.createRefundPolicy(operator.id, adminUserId, {
        name: 'Standard Tiered Policy',
        isDefault: true,
        rules: [
          { minHoursBefore: 24, refundPercent: 90 },
          { minHoursBefore: 6, refundPercent: 50 },
          { minHoursBefore: 0, refundPercent: 0 },
        ],
      });
    }

    const stopSpecs = [
      { name: 'Thrissur Sakthan Stand', lat: 10.5161, lng: 76.2144 },
      { name: 'Chalakudy Town', lat: 10.3072, lng: 76.332 },
      { name: 'Angamaly KSRTC', lat: 10.196, lng: 76.386 },
      { name: 'Ernakulam Vyttila Hub', lat: 9.9675, lng: 76.3183 },
    ];

    const existingStops = await operatorService.listStops(operator.id);
    const stopMap = new Map(existingStops.map((s) => [s.name, s.id]));
    for (const spec of stopSpecs) {
      if (!stopMap.has(spec.name)) {
        const created = await operatorService.createStop(operator.id, spec);
        stopMap.set(spec.name, created.id);
      }
    }

    const existingRoutes = await operatorService.listRoutes(operator.id);
    let routeId = existingRoutes.find((r) => r.name === 'Thrissur - Ernakulam NH544')?.id;
    if (!routeId) {
      const s1 = stopMap.get('Thrissur Sakthan Stand')!;
      const s2 = stopMap.get('Chalakudy Town')!;
      const s3 = stopMap.get('Angamaly KSRTC')!;
      const s4 = stopMap.get('Ernakulam Vyttila Hub')!;

      const route = await operatorService.createRoute(operator.id, {
        name: 'Thrissur - Ernakulam NH544',
        status: 'active',
        stops: [
          { stopId: s1, seq: 1, offsetMinutesFromStart: 0 },
          { stopId: s2, seq: 2, offsetMinutesFromStart: 40 },
          { stopId: s3, seq: 3, offsetMinutesFromStart: 70 },
          { stopId: s4, seq: 4, offsetMinutesFromStart: 120 },
        ],
        stopFares: [
          { fromStopId: s1, toStopId: s2, farePaise: 10000 },
          { fromStopId: s1, toStopId: s3, farePaise: 13000 },
          { fromStopId: s1, toStopId: s4, farePaise: 18000 },
          { fromStopId: s2, toStopId: s3, farePaise: 10000 },
          { fromStopId: s2, toStopId: s4, farePaise: 14000 },
          { fromStopId: s3, toStopId: s4, farePaise: 11000 },
        ],
      });
      routeId = route.id;
    }

    const existingBuses = await operatorService.listBuses(operator.id);
    let bus = existingBuses.find((b) => b.regNo === 'KL08AB1234');
    if (!bus) {
      const inserted = await db
        .insertInto('buses')
        .values({
          operator_id: operator.id,
          reg_no: 'KL08AB1234',
          name: 'Malabar Cruiser 40',
          seats_total: 40,
          qr_token: generateOpaqueToken(),
        })
        .returning([
          'id',
          'operator_id',
          'reg_no',
          'name',
          'seats_total',
          'qr_token',
          'status',
          'created_at',
        ])
        .executeTakeFirstOrThrow();
      bus = {
        id: inserted.id,
        operatorId: inserted.operator_id,
        regNo: inserted.reg_no,
        name: inserted.name,
        seatsTotal: inserted.seats_total,
        qrToken: inserted.qr_token,
        status: inserted.status,
        createdAt: inserted.created_at.toISOString(),
      };
    }

    const assignments = await operatorService.listDriverAssignments(operator.id);
    if (assignments.length === 0) {
      await operatorService.createDriverAssignment(operator.id, {
        driverUserId: driver.id,
        busId: bus.id,
        activeFrom: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
        activeTo: null,
      });
    }

    const existingSchedules = await operatorService.listSchedules(operator.id);
    if (existingSchedules.length === 0) {
      const todayIst = toIstDateString(new Date());
      await operatorService.createSchedule(operator.id, {
        routeId,
        busId: bus.id,
        departureTime: '06:30',
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        farePaise: 18000,
        activeFrom: todayIst,
      });
      await operatorService.createSchedule(operator.id, {
        routeId,
        busId: bus.id,
        departureTime: '23:45',
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        farePaise: 18000,
        activeFrom: todayIst,
      });
    }

    const gen = await operatorService.generateTripsForWindow({
      operatorId: operator.id,
      windowDays: TRIP_GENERATION_WINDOW_DAYS,
    });

    process.stdout.write(
      `Seeded demo operator=${operator.slug}, generatedTrips=${gen.generatedCount}\n`,
    );
  } finally {
    await pool.end();
  }
}

await seedDemo();
