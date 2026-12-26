// Acceptance probe for the disposable 4D project in apps/reference-server.
// Run after starting that project as a 4D Server (verified on 21.2) with its
// REST server on localhost port 28080.
//
// Environment overrides: FOURD_URL, FOURD_ADMIN_USERNAME, FOURD_ADMIN_PASSWORD,
// FOURD_STAFF_USERNAME, FOURD_STAFF_PASSWORD.
import { createFourD, createFetchTransport } from '../packages/mobile/dist/index.js';

class MemoryCookies {
  #cookie;
  async getForUrl() { return this.#cookie; }
  async setFromResponse(_url, headers) {
    const pairs = headers.flatMap((h) => h.split('\n')).map((h) => h.split(';')[0].trim()).filter((h) => h.includes('='));
    if (pairs.length) this.#cookie = pairs.join('; ');
  }
  async clearForUrl() { this.#cookie = undefined; }
  async hasSession() { return Boolean(this.#cookie); }
  async getCapabilities() { return { persistent: false, readable: true, supportsMultipleDomains: false }; }
}
function make(username, password, appId) {
  return createFourD({
    baseUrl: process.env.FOURD_URL ?? 'http://127.0.0.1:28080', serverId: 'real-4d-reference', applicationId: appId,
    auth: { kind: 'force-login' }, transport: createFetchTransport(), cookieStore: new MemoryCookies(),
    allowInsecureHttp: true, requestTimeoutMs: 10000, credentials: async () => ({ username, password }),
  });
}
const log = (name, value) => console.log(name, JSON.stringify(value));
const adminUser = process.env.FOURD_ADMIN_USERNAME ?? 'admin';
const adminPassword = process.env.FOURD_ADMIN_PASSWORD ?? '4d-test-admin-2026';
const staffUser = process.env.FOURD_STAFF_USERNAME ?? 'staff';
const staffPassword = process.env.FOURD_STAFF_PASSWORD ?? '4d-test-staff-2026';
const client = make(adminUser, adminPassword, 'sdk-real-admin');
const staff = make(staffUser, staffPassword, 'sdk-real-staff');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
try {
  log('initial', client.session.state());
  log('login', await client.session.login({ username: adminUser, password: adminPassword }));
  const catalog = await client.catalog.get();
  log('catalog', { dataClasses: catalog.dataclasses.length, names: catalog.dataclasses.map((d) => d.name) });
  const catalogAll = await client.catalog.getAll();
  log('catalog-all', { rawKeys: Object.keys(catalogAll.raw ?? {}).slice(0, 8) });
  const dc = client.dataClass('Employees');
  const q = await dc.query({ filter: 'active = true', top: 5, orderBy: 'name' });
  log('query', { count: q.count, names: q.entities.map((e) => e.name) });

  const created = await dc.create({ name: 'Real SDK', email: 'real@example.test', active: true, departmentID: 'dept-sales' });
  log('create', { key: created.__KEY, stamp: created.__STAMP });
  const updated = await dc.update(created, { name: 'Real SDK Updated' });
  log('update', { name: updated.name, stamp: updated.__STAMP });
  let conflict;
  try { await dc.update({ __KEY: created.__KEY, __STAMP: created.__STAMP }, { name: 'Stale' }); }
  catch (e) { conflict = { kind: e.kind, status: e.details?.status, serverCode: e.details?.serverCode }; }
  log('stale', conflict);

  const fetched = await dc.get(created.__KEY);
  log('get', { name: fetched.name, stamp: fetched.__STAMP });

  const rollbackA = await dc.create({ name: 'Rollback A', email: 'rollback-a@example.test', active: true, departmentID: 'dept-sales' });
  const rollbackB = await dc.create({ name: 'Rollback B', email: 'rollback-b@example.test', active: true, departmentID: 'dept-sales' });
  const lastBatch = await dc.saveMany([
    { __KEY: rollbackA.__KEY, __STAMP: rollbackA.__STAMP, name: 'Batch A Updated' },
    { __KEY: rollbackB.__KEY, __STAMP: rollbackB.__STAMP, name: 'Batch B Updated' },
  ], { atomic: true });
  const firstBatchRead = await dc.get(rollbackA.__KEY);
  const secondBatchRead = await dc.get(rollbackB.__KEY);
  log('atomic-update', { responseLastKey: lastBatch.__KEY, responseLastName: lastBatch.name, firstRowName: firstBatchRead.name, secondRowName: secondBatchRead.name });

  let atomicFailure;
  try {
    await dc.saveMany([
      { __KEY: rollbackA.__KEY, __STAMP: firstBatchRead.__STAMP, name: 'Must Roll Back' },
      { __KEY: rollbackB.__KEY, __STAMP: Number(secondBatchRead.__STAMP) - 1, name: 'Stale Row' },
    ], { atomic: true });
  } catch (e) { atomicFailure = { kind: e.kind, status: e.details?.status }; }
  const afterAtomicFailure = await dc.get(rollbackA.__KEY);
  log('atomic-rollback', { failure: atomicFailure, nameAfterFailure: afterAtomicFailure.name, stampAfterFailure: afterAtomicFailure.__STAMP });
  await dc.delete(rollbackA.__KEY); await dc.delete(rollbackB.__KEY);

  const fn = await client.functions.datastore('mobileCapabilities');
  log('datastore-function', fn);
  const pushInput = { mutations: [{ mutationId: 'probe-mutation-1', kind: 'create', dataClass: 'Employees', payload: { name: 'Offline' } }] };
  const pushed = await client.functions.datastore('pushMobileMutations', [pushInput]);
  const pushedAgain = await client.functions.datastore('pushMobileMutations', [pushInput]);
  const pulled = await client.functions.datastore('pullMobileChanges', [{ cursor: null }]);
  log('mobile-push-pull', { pushed, pushedAgain, pulled });
  const search = await dc.call('mobileSearch', 'active = true', 2);
  log('dataclass-function', { array: Array.isArray(search), count: Array.isArray(search) ? search.length : search.__COUNT, names: Array.isArray(search) ? search.map((e) => e.name) : search.__ENTITIES?.map((e) => e.name) });
  const entityFn = await dc.callOn(created.__KEY, 'touch');
  log('entity-function', { name: entityFn.name, stamp: entityFn.__STAMP });
  const es = await dc.openEntitySet({ filter: 'active = true', top: 2 });
  log('entityset-id', es.id);
  const page = await es.page({ top: 2 });
  log('entityset-page', { count: page.count, names: page.entities.map((e) => e.name) });
  await es.release();
  log('entityset-release', 'ok');

  const upload = await client.media.upload(png, { kind: 'image', mimeType: 'image/png' });
  log('upload', { id: upload.id, reference: upload.reference });
  const withPhoto = await dc.update(fetched, { photo: upload.reference });
  const deferred = withPhoto.photo?.__deferred?.uri;
  log('picture-attached', { deferred, stamp: withPhoto.__STAMP });
  const downloadUri = client.media.imageUri(withPhoto.photo);
  const downloaded = await client.media.download(downloadUri);
  const downloadedBytes = Buffer.from(downloaded);
  const pngSignature = downloadedBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const imageWidth = downloadedBytes.readUInt32BE(16);
  const imageHeight = downloadedBytes.readUInt32BE(20);
  log('picture-download', { uri: downloadUri, bytes: downloaded.length, pngSignature, imageWidth, imageHeight });

  await dc.delete(created.__KEY);
  let missing;
  try { await dc.get(created.__KEY); } catch (e) { missing = { kind: e.kind, status: e.details?.status }; }
  log('deleted', missing);

  log('staff-login', await staff.session.login({ username: staffUser, password: staffPassword }));
  const staffQuery = await staff.dataClass('Employees').query({ top: 1 });
  log('staff-read', { count: staffQuery.count });
  let staffWrite;
  try { await staff.dataClass('Employees').create({ name: 'Denied', email: 'd@example.test', active: true, departmentID: 'dept-sales' }); }
  catch (e) { staffWrite = { kind: e.kind, status: e.details?.status }; }
  log('staff-write-denied', staffWrite);
  if (conflict?.kind !== 'conflict') throw new Error('stale update was not mapped to conflict');
  if (atomicFailure?.kind !== 'conflict') throw new Error('atomic stale row did not fail with conflict');
  if (afterAtomicFailure.name === 'Must Roll Back') throw new Error('atomic batch was not rolled back');
  if (firstBatchRead.name !== 'Batch A Updated') throw new Error('batch update did not update the first row');
  if (catalog.dataclasses.length < 4) throw new Error('catalog did not return the reference dataclasses');
  if (pushed?.accepted?.length !== 1 || pushedAgain?.accepted?.length !== 1) throw new Error('push starter did not acknowledge the mutation');
  if (pulled?.hasMore !== false || !Array.isArray(pulled?.changes)) throw new Error('pull starter did not return the documented empty page');
  if (missing?.kind !== 'not-found') throw new Error('deleted entity was still readable');
  if (staffWrite?.kind !== 'authorization') throw new Error('staff write was not denied by role');
  if (!pngSignature || imageWidth !== 1 || imageHeight !== 1) throw new Error('downloaded image is not the expected PNG');
  console.log('REAL_4D_PROBE_OK');
} catch (error) {
  console.error('FAILED', error?.kind, error?.message, error?.details);
  process.exitCode = 1;
} finally {
  await client.dispose();
  await staff.dispose();
}
