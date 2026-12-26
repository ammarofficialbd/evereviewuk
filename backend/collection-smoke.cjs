require('dotenv/config');
process.env.LOG_LEVEL = 'silent';
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const { Test } = require('@nestjs/testing');
const http = require('supertest');
const { AppModule } = require('./dist/app/app.module');
const {
  PrismaService,
} = require('./dist/infrastructure/database/prisma.service');
const { Collections } = require('./dist/modules/intelligence/collections');
const db = new PrismaClient();
const rollback = new Error('rollback');
async function verify(tx) {
  const client = new Proxy(tx, {
    get(target, key) {
      if (key === '$transaction') return (fn) => fn(tx);
      return target[key];
    },
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue(client)
    .compile();
  const app = moduleRef.createNestApplication();
  const worker = app.get(Collections);
  worker.onModuleInit = () => {};
  try {
    app.useGlobalPipes(
      new (require('@nestjs/common').ValidationPipe)({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    const server = http(app.getHttpServer()),
      root = '/admin/collections';
    await server.get(root).expect(401);
    await server.get('/admin/business-intelligence/scans').expect(401);
    const login = await server
      .post('/auth/login')
      .send({
        email: process.env.SEED_ADMIN_EMAIL,
        password: process.env.SEED_ADMIN_PASSWORD,
      })
      .expect(201);
    const token = 'Bearer ' + login.body.accessToken;
    const post = (url, b) =>
      server.post(url).set('Authorization', token).send(b);
    const get = (url) => server.get(url).set('Authorization', token);
    const ordinary = await server
      .post('/auth/register')
      .send({
        name: 'Smoke User',
        email: 'smoke' + Date.now() + '@example.org',
        password: 'LocalTestOnly-789',
      })
      .expect(201);
    await server
      .get(root)
      .set('Authorization', 'Bearer ' + ordinary.body.accessToken)
      .expect(403);
    const task = {
      country: 'BD',
      city: 'Dhaka',
      category: 'Test',
      query: 'Smoke',
      limit: 3,
      language: 'en',
      source: 'catalog',
      authorized: true,
    };
    const legacy = (await post(root, { ...task, source: 'places' }).expect(201))
      .body;
    await tx.collectionJob.update({
      where: { id: legacy.id },
      data: { status: 'FAILED' },
    });
    const converted = (
      await post(root + '/' + legacy.id, {
        action: 'chromium',
        authorized: true,
        version: 0,
      }).expect(201)
    ).body;
    assert.equal(converted.criteria.source, 'chromium');
    assert.equal(converted.status, 'DISCOVERY');
    const maps = require('./dist/modules/intelligence/maps-browser');
    assert.throws(() =>
      maps.mapsListing('https://example.org/maps/place/untrusted'),
    );
    const clicked = [];
    maps.discoverMaps = async () =>
      ['First', 'Next'].map((label) => ({
        maps: { label, href: 'https://www.google.com/maps/place/' + label },
      }));
    maps.readMaps = async ({ label }) => {
      clicked.push(label);
      return { record: { name: label }, extras: { Rating: '4 stars' } };
    };
    const advance = async () => {
      await worker.run(
        await tx.collectionJob.findUniqueOrThrow({ where: { id: legacy.id } }),
      );
      return (await get(root + '/' + legacy.id).expect(200)).body;
    };
    const queue = await advance();
    assert.deepEqual(queue.results, ['First', 'Next']);
    assert.equal(queue.status, 'COLLECT');
    assert.deepEqual(clicked, []);
    const first = await advance();
    assert.equal(first.status, 'COLLECT');
    assert.equal(first.collected, 1);
    assert.deepEqual(clicked, ['First']);
    const ready = await advance();
    assert.equal(ready.status, 'REVIEW');
    assert.deepEqual(ready.progress, ['Pending', 'Pending']);
    assert.equal(ready.item.maps.extras.Rating, '4 stars');
    assert.deepEqual(clicked, ['First', 'Next']);
    const chosen = (
      await post(root + '/' + legacy.id, {
        action: 'select',
        index: 1,
        version: ready.version,
      }).expect(201)
    ).body;
    assert.equal(chosen.item.record.name, 'Next');
    const after = (
      await post(root + '/' + legacy.id, {
        action: 'deny',
        version: chosen.version,
      }).expect(201)
    ).body;
    assert.equal(after.item.record.name, 'First');
    const record = {
      country: 'BD',
      city: 'Dhaka',
      name: 'Smoke ' + Date.now(),
      category: 'Test',
      website: null,
      address: 'Test Road',
      services: ['Repair'],
      products: ['Desk'],
      people: ['Test Person | Manager'],
      socials: ['https://www.instagram.com/example/'],
      hours: ['Monday 09:00 - 17:00'],
      photos: ['https://example.org/photo.jpg'],
      description: 'Test about',
      postalCode: '1000',
      primaryEmail: 'sales@sample.test',
      secondaryEmails: ['info@sample.test', 'sales@sample.test'],
      primaryPhone: '+442012345678',
      secondaryPhones: ['02012345678', '02087654321'],
    };
    process.env.COLLECTION_CATALOG = JSON.stringify(
      [1, 2, 3].map((i) => ({ url: 'https://example.org/' + i, record })),
    );
    await post(root, {
      ...task,
      source: 'websites',
      urls: ['https://maps.google.com/'],
    }).expect(400);
    const {
      body: { id },
    } = await post(root, task).expect(201);
    const url = root + '/' + id;
    const run = async () => {
      await worker.run(
        await tx.collectionJob.findUniqueOrThrow({ where: { id } }),
      );
      return (await get(url).expect(200)).body;
    };
    let j = await run();
    assert.equal(j.status, 'COLLECT');
    j = await run();
    assert.equal(j.status, 'COLLECT');
    j = await run();
    assert.equal(j.status, 'REVIEW');
    assert.equal(j.collected, 3);
    assert.equal(await tx.business.count({ where: { name: record.name } }), 0);
    assert.equal(j.total, 3);
    const act = async (action, more = {}) => {
      j = (await post(url, { version: j.version, action, ...more }).expect(201))
        .body;
    };
    await act('pause');
    assert.equal(j.status, 'PAUSED');
    await act('resume');
    assert.equal(j.status, 'REVIEW');
    const prev = j.version;
    await act('deny');
    assert.equal(j.status, 'REVIEW');
    await post(url, { version: prev, action: 'deny' }).expect(409);
    await act('pause');
    await act('resume');
    assert.equal(j.status, 'REVIEW');
    await act('approve', { authorized: true, record });
    const stored = await tx.business.findFirstOrThrow({
      where: { name: record.name },
      include: {
        contacts: true,
        services: true,
        products: true,
        people: true,
        socials: true,
        hours: true,
        locations: true,
      },
    });
    assert.equal(stored.contacts.length, 4);
    assert.equal(stored.contacts.filter((c) => !c.isPrimary).length, 2);
    assert.equal(stored.people[0].designation, 'Manager');
    assert.equal(stored.services[0].name, 'Repair');
    assert.equal(stored.socials[0].platform, 'INSTAGRAM');
    assert.equal(stored.locations[0].postalCode, '1000');
    assert.equal(j.matches.length, 1);
    await act('approve', { authorized: true, record, link: j.matches[0].id });
    assert.equal(j.status, 'DONE');
    const directory = await server
      .get('/businesses?limit=100&page=1&q=' + encodeURIComponent(record.name))
      .expect(200);
    assert.equal(directory.body.items.length, 1);
    assert.equal(j.approved, 2);
    assert.equal(j.denied, 1);
    assert.equal(await tx.business.count({ where: { name: record.name } }), 1);
    assert.equal(await tx.auditLog.count({ where: { entityId: id } }), 8);
  } finally {
    await app.close();
  }
  throw rollback;
}
db.$transaction(verify, { timeout: 30000 })
  .catch((e) => {
    if (e !== rollback) {
      console.error(e.stack?.split('\n').slice(0, 5).join('\n'));
      process.exitCode = 1;
    } else console.log('Collection checks passed and rolled back');
  })
  .finally(() => db.$disconnect());
