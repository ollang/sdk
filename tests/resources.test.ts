import { Ollang } from '../src/index';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

/**
 * These tests exercise the request each resource method builds — path, method,
 * query parameters and body — against a stubbed HTTP layer. No network is used.
 */

interface RecordedCall {
  method: string;
  path: string;
  params?: any;
  data?: any;
  formData?: FormData;
}

function makeClient(response: any = { ok: true }) {
  const ollang = new Ollang({ apiKey: 'test-key' });
  const calls: RecordedCall[] = [];
  const client: any = ollang.getClient();

  client.get = jest.fn(async (path: string, params?: any) => {
    calls.push({ method: 'GET', path, params });
    return response;
  });
  client.post = jest.fn(async (path: string, data?: any) => {
    calls.push({ method: 'POST', path, data });
    return response;
  });
  client.patch = jest.fn(async (path: string, data?: any) => {
    calls.push({ method: 'PATCH', path, data });
    return response;
  });
  client.delete = jest.fn(async (path: string) => {
    calls.push({ method: 'DELETE', path });
    return response;
  });
  client.getBuffer = jest.fn(async (path: string, params?: any) => {
    calls.push({ method: 'GET', path, params });
    return Buffer.from('xlsx-bytes');
  });
  client.postBuffer = jest.fn(async (path: string, data?: any) => {
    calls.push({ method: 'POST', path, data });
    return Buffer.from('xlsx-bytes');
  });
  client.uploadFile = jest.fn(async (path: string, formData: FormData) => {
    calls.push({ method: 'POST', path, formData });
    return response;
  });

  return { ollang, calls };
}

describe('memories', () => {
  it('uses the right paths and verbs', async () => {
    const { ollang, calls } = makeClient();

    await ollang.memories.list();
    await ollang.memories.create('Brand terms');
    await ollang.memories.get('m1');
    await ollang.memories.update('m1', 'Renamed');
    await ollang.memories.delete('m1');

    expect(calls[0]).toMatchObject({ method: 'GET', path: '/integration/memories' });
    expect(calls[1]).toMatchObject({
      method: 'POST',
      path: '/integration/memories',
      data: { title: 'Brand terms' },
    });
    expect(calls[2].path).toBe('/integration/memories/m1');
    expect(calls[3]).toMatchObject({ method: 'PATCH', data: { title: 'Renamed' } });
    expect(calls[4].method).toBe('DELETE');
  });

  it('imports items and polls the job', async () => {
    const { ollang, calls } = makeClient();
    const items = [
      { sourceLanguage: 'en', targetLanguage: 'fr', sourceText: 'hi', targetText: 'salut' },
    ];

    await ollang.memories.importItems('m1', items);
    await ollang.memories.getImportJob('j1');

    expect(calls[0]).toMatchObject({
      path: '/integration/memories/m1/items/import',
      data: { items },
    });
    expect(calls[1].path).toBe('/integration/memories/import-jobs/j1');
  });
});

describe('folders', () => {
  it('lists with pagination and filters language pairs', async () => {
    const { ollang, calls } = makeClient();

    await ollang.folders.list({ pageOptions: { page: 2, take: 5, search: 'promo' } });
    await ollang.folders.orderLanguagePairs('f1', 'completed');

    expect(calls[0]).toMatchObject({
      path: '/integration/folder',
      params: { page: 2, take: 5, search: 'promo' },
    });
    expect(calls[1]).toMatchObject({
      path: '/integration/folder/f1/order-language-pairs',
      params: { status: 'completed' },
    });
  });

  it('assigns and unassigns translators', async () => {
    const { ollang, calls } = makeClient();

    await ollang.folders.assignTranslator('f1', {
      translatorId: 't1',
      deadline: '2026-01-01',
      targetLanguage: 'fr',
    });
    await ollang.folders.unassignTranslator('f1', { targetLanguage: 'fr' });

    expect(calls[0]).toMatchObject({
      path: '/integration/folder/f1/assign-translator-to-orders',
      data: { translatorId: 't1', deadline: '2026-01-01', targetLanguage: 'fr' },
    });
    expect(calls[1]).toMatchObject({
      path: '/integration/folder/f1/unassign-translator-from-orders',
      data: { targetLanguage: 'fr' },
    });
  });

  it('exports xlsx as a buffer and writes it to disk', async () => {
    const { ollang, calls } = makeClient();
    const os = require('os');
    const path = require('path');
    const fs = require('fs');

    const buffer = await ollang.folders.exportXlsx({
      folderIds: ['f1', 'f2'],
      targetLanguages: ['fr', 'de'],
    });
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/integration/folder/export-xlsx',
      data: { folderIds: ['f1', 'f2'], targetLanguages: ['fr', 'de'] },
    });

    const target = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'ollang-')),
      'nested',
      'folders.xlsx'
    );
    const written = await ollang.folders.exportXlsxToFile(
      { folderIds: ['f1'], targetLanguages: ['fr'] },
      target
    );
    expect(written).toBe(target);
    expect(fs.readFileSync(target).toString()).toBe('xlsx-bytes');
  });
});

describe('order creation', () => {
  const params = {
    orderType: 'aiDubbing' as const,
    level: 0,
    projectId: 'p1',
    targetLanguageConfigs: [
      { language: 'fr', isRush: false },
      { language: 'de', isRush: false },
    ],
  };
  const created = [
    { orderId: 'o-cc', orderType: 'cc' },
    { orderId: 'o-dub-fr', orderType: 'aiDubbing' },
    { orderId: 'o-sub', orderType: 'subtitle' },
    { orderId: 'o-dub-de', orderType: 'aiDubbing' },
  ];

  it('createAll returns every created order from a single request', async () => {
    const { ollang, calls } = makeClient(created);

    const orders = await ollang.orders.createAll(params);

    expect(orders).toEqual(created);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/integration/orders/create',
      data: params,
    });
  });

  it.each([true, false])('sends an explicit LipSync selection of %s', async (enabled) => {
    const { ollang, calls } = makeClient(created);

    await ollang.orders.createAll({ ...params, isLipsyncNewEnabled: enabled });

    expect(calls[0].data).toEqual({ ...params, isLipsyncNewEnabled: enabled });
  });

  it('create still returns one order of the requested type', async () => {
    const { ollang, calls } = makeClient(created);

    const order = await ollang.orders.create(params);

    expect(calls).toHaveLength(1);
    expect(order).toMatchObject({
      id: 'o-dub-fr',
      orderType: 'aiDubbing',
      level: 0,
      projectId: 'p1',
      targetLanguageConfigs: params.targetLanguageConfigs,
    });
  });

  it('create returns the first order for other order types', async () => {
    const { ollang } = makeClient([
      { orderId: 'o1', orderType: 'document' },
      { orderId: 'o2', orderType: 'document' },
    ]);

    const order = await ollang.orders.create({ ...params, orderType: 'document' });

    expect(order.id).toBe('o1');
  });

  it.each(['create', 'createAll'] as const)(
    '%s throws when no order is returned',
    async (method) => {
      const { ollang } = makeClient([]);

      await expect(ollang.orders[method](params)).rejects.toThrow('No order ID returned from API');
    }
  );
});

describe('order extras', () => {
  it('hits the review and embedding endpoints', async () => {
    const { ollang, calls } = makeClient();

    await ollang.orders.cancelHumanReview('o1');
    await ollang.orders.requestSubtitleEmbedding('o1');
    await ollang.orders.reviewInfo('o1');

    expect(calls[0].path).toBe('/integration/orders/o1/cancel-human-review');
    expect(calls[1].path).toBe('/integration/orders/o1/subtitle-embedding');
    expect(calls[2]).toMatchObject({
      method: 'GET',
      path: '/integration/orders/o1/review/info',
    });
  });

  it('exports an order as xlsx', async () => {
    const { ollang, calls } = makeClient();

    const buffer = await ollang.orders.exportXlsx('o1');

    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(calls[0]).toMatchObject({
      method: 'GET',
      path: '/integration/orders/o1/export-xlsx',
    });
  });

  it('serializes rerun params including triggerFullChain', async () => {
    const { ollang, calls } = makeClient({
      success: true,
      triggerFullChain: true,
      triggeredOrderIds: ['o1', 'o2'],
    });

    await ollang.orders.rerun('o1');
    await ollang.orders.rerun('o1', { freeReRun: true });
    const res = await ollang.orders.rerun('o1', { triggerFullChain: true });

    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/integration/orders/o1/rerun',
      data: undefined,
    });
    expect(calls[1].data).toMatchObject({ freeReRun: true });
    expect(calls[2].data).toMatchObject({ triggerFullChain: true });
    expect(res.triggerFullChain).toBe(true);
    expect(res.triggeredOrderIds).toEqual(['o1', 'o2']);
  });
});

describe('content, billing, locales and figma', () => {
  it('imports and exports content', async () => {
    const { ollang, calls } = makeClient();
    const translations = [{ sourceText: 'hi', targetText: 'salut' }];

    await ollang.content.import({ targetLanguage: 'fr', translations });
    await ollang.content.export({ targetLanguages: ['fr', 'de'], tags: ['ui'] });

    expect(calls[0]).toMatchObject({
      path: '/integration/content/import',
      data: { targetLanguage: 'fr', translations },
    });
    expect(calls[1]).toMatchObject({
      path: '/integration/content/export',
      params: { targetLanguages: ['fr', 'de'], tags: ['ui'] },
    });
  });

  it('sends bracketed billing query parameters', async () => {
    const { ollang, calls } = makeClient();

    await ollang.billing.credits();
    await ollang.billing.consumption({
      pageOptions: { page: 2 },
      filter: { from: '2026-01-01', provider: 'deepl' },
    });

    expect(calls[0].path).toBe('/integration/credits');
    expect(calls[1]).toMatchObject({
      path: '/integration/consumption',
      params: {
        'pageOptions[page]': 2,
        'filter[from]': '2026-01-01',
        'filter[provider]': 'deepl',
      },
    });
  });

  it('resolves locales and escapes the validated tag', async () => {
    const { ollang, calls } = makeClient();

    await ollang.locales.languages();
    await ollang.locales.search('portu');
    await ollang.locales.validate('pt-PT');
    await ollang.locales.validate('pt/PT');

    expect(calls[0].path).toBe('/integration/locales/languages');
    expect(calls[1].params).toEqual({ q: 'portu' });
    expect(calls[2].path).toBe('/integration/locales/validate/pt-PT');
    expect(calls[3].path).toBe('/integration/locales/validate/pt%2FPT');
  });

  it('creates and tracks figma orders', async () => {
    const { ollang, calls } = makeClient();

    await ollang.figma.createOrder({
      fileKey: 'abc',
      fileUrl: 'https://figma.com/file/abc',
      sourceLanguage: 'en',
      targetLanguages: ['fr'],
      folderId: 'f1',
    });
    await ollang.figma.listOrders('abc');
    await ollang.figma.orderStatus('o1');

    expect(calls[0]).toMatchObject({
      path: '/integration/orders/figma/create',
      data: { fileKey: 'abc', folderId: 'f1' },
    });
    expect(calls[1].params).toEqual({ fileKey: 'abc' });
    expect(calls[2].path).toBe('/integration/orders/figma/o1/status');
  });
});

describe('url-based creation', () => {
  it('creates a project from a url', async () => {
    const { ollang, calls } = makeClient();

    await ollang.projects.createByUrl({
      url: 'https://example.com/a.mp4',
      name: 'a.mp4',
      sourceLanguage: 'en',
      notes: [{ details: 'intro', timeStamp: '00:00:01' }],
    });

    expect(calls[0]).toMatchObject({
      path: '/integration/project/create-by-url',
      data: { url: 'https://example.com/a.mp4', name: 'a.mp4' },
    });
  });

  it('registers a remote upload as originalname', async () => {
    const { ollang, calls } = makeClient();

    await ollang.uploads.directUrl({
      url: 'https://example.com/a.mp4',
      name: 'a.mp4',
      size: 1234,
      sourceLanguage: 'en',
    });

    expect(calls[0]).toMatchObject({
      path: '/integration/upload/direct-url',
      data: {
        url: 'https://example.com/a.mp4',
        originalname: 'a.mp4',
        size: 1234,
        sourceLanguage: 'en',
      },
    });
    expect(calls[0].data.name).toBeUndefined();
  });
});

describe('uploads', () => {
  /** The filename the multipart part was sent under. */
  const sentFilename = (call: RecordedCall) => (call.formData?.get('file') as File).name;

  it('sends a bare Blob under the display name rather than "blob"', async () => {
    const { ollang, calls } = makeClient();

    await ollang.uploads.direct({
      file: new Blob(['{}']),
      name: 'en.json',
      sourceLanguage: 'en',
    });

    expect(calls[0].path).toBe('/integration/upload/direct');
    // A Blob has no name, so FormData would otherwise default to "blob" and
    // the platform would store the upload as `<name>.blob`.
    expect(sentFilename(calls[0])).toBe('en.json');
  });

  it("sends a File under the File's own name", async () => {
    const { ollang, calls } = makeClient();

    await ollang.uploads.direct({
      file: new File(['{}'], 'en.json'),
      name: 'strings',
      sourceLanguage: 'en',
    });

    expect(sentFilename(calls[0])).toBe('en.json');
  });

  it('prefers an explicit filename over both', async () => {
    const { ollang, calls } = makeClient();

    await ollang.uploads.direct({
      file: new File(['{}'], 'tmp-download'),
      filename: 'en.json',
      name: 'strings',
      sourceLanguage: 'en',
    });

    expect(sentFilename(calls[0])).toBe('en.json');
    expect(calls[0].formData?.get('name')).toBe('strings');
  });

  it('names the VTT part', async () => {
    const { ollang, calls } = makeClient();

    await ollang.uploads.vtt({ file: new Blob(['WEBVTT']), projectId: 'p1', name: 'Subtitles' });
    await ollang.uploads.vtt({
      file: new File(['WEBVTT'], 'fr.vtt'),
      projectId: 'p1',
      name: 'French',
      sourceLanguage: 'fr',
    });

    expect(calls[0].path).toBe('/integration/upload/vtt');
    expect(sentFilename(calls[0])).toBe('subtitles.vtt');
    expect(sentFilename(calls[1])).toBe('fr.vtt');
    expect(calls[0].formData?.get('projectId')).toBe('p1');
    expect(calls[0].formData?.get('name')).toBe('Subtitles');
    expect(calls[0].formData?.has('orderId')).toBe(false);
    expect(calls[0].formData?.has('sourceLanguage')).toBe(false);
    expect(calls[1].formData?.get('sourceLanguage')).toBe('fr');
  });

  it('returns the project identifier from a VTT upload', async () => {
    const { ollang } = makeClient({ projectId: 'p1' });
    const result = await ollang.uploads.vtt({
      file: new Blob(['WEBVTT']),
      projectId: 'p1',
      name: 'Subtitles',
    });
    expect(result.projectId).toBe('p1');
  });
});

describe('order evaluation response', () => {
  it.each([null, { id: 'eval1', orderId: 'o1', createdAt: '2026-09-04T00:00:00Z' }])(
    'exposes latestEvaluation as returned by the API: %j',
    async (latestEvaluation) => {
      const { ollang } = makeClient({ id: 'o1', latestEvaluation });
      expect((await ollang.orders.get('o1')).latestEvaluation).toEqual(latestEvaluation);
    }
  );
});

describe('module shape', () => {
  it('preserves default and named imports in the built package under native ESM', () => {
    const cwd = resolve(__dirname, '..');
    execFileSync(process.execPath, [require.resolve('typescript/bin/tsc')], { cwd });
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import assert from 'node:assert/strict';
      import Default, { Ollang, Scans, CMS, OllangBrowser, TranslationManagementSystem } from './dist/index.js';
      assert.equal(Default, Ollang);
      assert.ok(new Default({ apiKey: 'test' }));
      for (const value of [Scans, CMS, OllangBrowser, TranslationManagementSystem]) {
        assert.equal(typeof value, 'function');
      }
    `,
      ],
      { cwd }
    );
  }, 30000);
  /**
   * `import Ollang from '@ollang-dev/sdk'` used to throw "Ollang is not a
   * constructor": Node binds a CommonJS module's default export to
   * `module.exports`, which was the namespace object rather than the class.
   */
  it('exposes the class as the default export and as a named one', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const sdk = require('../src/index');

    expect(typeof sdk).toBe('function');
    expect(() => new sdk({ apiKey: 'k' })).not.toThrow();
    expect(sdk.default).toBe(sdk);
    expect(sdk.Ollang).toBe(sdk);
  });

  it('keeps the other named exports reachable', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const sdk = require('../src/index');

    expect(typeof sdk.OllangBrowser).toBe('function');
    expect(typeof sdk.TranslationManagementSystem).toBe('function');
  });
});
