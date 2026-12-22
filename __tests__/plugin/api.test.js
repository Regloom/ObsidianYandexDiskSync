jest.mock('obsidian');

const obsidian = require('obsidian');
const { createPlugin } = require('../../tests/testUtils');

const API_BASE = 'https://cloud-api.yandex.net/v1/disk';

describe('Yandex Disk API helpers', () => {
  beforeEach(() => {
    jest.useRealTimers();
  });

  test('ydGetUploadHref builds the correct URL', async () => {
    const plugin = createPlugin();
    plugin.http = jest.fn().mockResolvedValue({ href: 'https://upload' });

    const href = await plugin.ydGetUploadHref('disk:/Root/file.txt', true);

    expect(plugin.http).toHaveBeenCalledWith(
      'GET',
      `${API_BASE}/resources/upload?path=disk%3A%2FRoot%2Ffile.txt&overwrite=true`,
      { expectJson: true },
    );
    expect(href).toBe('https://upload');
  });

  test('ydEnsureFolder ignores 409, caches result, and rethrows other errors', async () => {
    const plugin = createPlugin();
    const conflict = Object.assign(new Error('HTTP 409: Folder exists'), { status: 409, message: 'HTTP 409: Folder exists' });
    plugin.http = jest
      .fn()
      .mockRejectedValueOnce(conflict) // disk:/Root
      .mockRejectedValueOnce(conflict) // disk:/Root/folder
      .mockRejectedValueOnce(new Error('Boom')); // disk:/Root/other

    await expect(plugin.ydEnsureFolder('disk:/Root/folder')).resolves.toBeUndefined();
    // Cached path does not hit API again
    await expect(plugin.ydEnsureFolder('disk:/Root/folder')).resolves.toBeUndefined();
    expect(plugin.http).toHaveBeenCalledTimes(2);
    // Different uncached sibling reuses cached disk:/Root and propagates non-409 error
    await expect(plugin.ydEnsureFolder('disk:/Root/other')).rejects.toThrow('Boom');
  });

  test('ydEnsureFolder creates parent folders top-down and caches all levels', async () => {
    const plugin = createPlugin();
    plugin.http = jest.fn().mockResolvedValue({});

    await plugin.ydEnsureFolder('app:/_backups/MyVault');
    await plugin.ydEnsureFolder('app:/_backups/MyVault');
    await plugin.ydEnsureFolder('app:/_backups');

    expect(plugin.http).toHaveBeenCalledTimes(2);
    expect(plugin.http).toHaveBeenNthCalledWith(
      1,
      'PUT',
      `${API_BASE}/resources?path=app%3A%2F_backups`,
      { maxAttempts: 1, noRetryStatuses: [409] },
    );
    expect(plugin.http).toHaveBeenNthCalledWith(
      2,
      'PUT',
      `${API_BASE}/resources?path=app%3A%2F_backups%2FMyVault`,
      { maxAttempts: 1, noRetryStatuses: [409] },
    );
  });

  test('ydDelete issues HTTP DELETE', async () => {
    const plugin = createPlugin();
    plugin.http = jest.fn().mockResolvedValue();

    await plugin.ydDelete('disk:/Root/file.txt', true);

    expect(plugin.http).toHaveBeenCalledWith(
      'DELETE',
      `${API_BASE}/resources?path=disk%3A%2FRoot%2Ffile.txt&permanently=true`,
    );
  });

  test('ydGetResource requests JSON', async () => {
    const plugin = createPlugin();
    plugin.http = jest.fn().mockResolvedValue({ ok: true });

    const data = await plugin.ydGetResource('disk:/Root/file.txt', { limit: 1 });

    expect(plugin.http).toHaveBeenCalledWith(
      'GET',
      `${API_BASE}/resources?limit=1&path=disk%3A%2FRoot%2Ffile.txt`,
      { expectJson: true },
    );
    expect(data).toEqual({ ok: true });
  });

  test('listLocalFilesInScope respects exclusions and size limit', () => {
    const plugin = createPlugin({
      settings: {
        localBasePath: 'vault',
        ignorePatterns: ['ignore/**'],
        excludeExtensions: ['png'],
        maxSizeDesktopMB: 1,
      },
    });
    const ok = { path: 'vault/notes/note.md', stat: { size: 100, mtime: 2000, ctime: 1000 } };
    const big = { path: 'vault/notes/big.md', stat: { size: 2 * 1024 * 1024, mtime: 2000, ctime: 1000 } };
    const ignored = { path: 'vault/ignore/doc.md', stat: { size: 10, mtime: 2000, ctime: 1000 } };
    const png = { path: 'vault/image.png', stat: { size: 10, mtime: 2000, ctime: 1000 } };
    const folder = new obsidian.TFolder('vault/folder');

    plugin.app.vault.getAllLoadedFiles = jest.fn(() => [ok, big, ignored, png, folder]);

    const result = plugin.listLocalFilesInScope();

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ rel: 'notes/note.md', size: 100, ext: 'md' });
  });
});
