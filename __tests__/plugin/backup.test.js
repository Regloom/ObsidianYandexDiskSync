jest.mock('obsidian');

const zlib = require('zlib');
const PluginClass = require('../../main.js');
const { helpers } = PluginClass;
const { createPlugin, makeTFile } = require('../../tests/testUtils');

describe('ZIP backup and archive builder', () => {
  beforeEach(() => {
    jest.useRealTimers();
  });

  test('buildZipArchive produces valid ZIP with UTF-8 Cyrillic names and DEFLATE payload', async () => {
    const noteText = 'Привет, Obsidian! '.repeat(20); // compressible (> 64 bytes)
    const rawBytes = new TextEncoder().encode(noteText);
    const zip = await helpers.buildZipArchive([
      { name: 'Заметки/тест.md', data: rawBytes, mtime: Date.UTC(2026, 5, 1, 12, 0, 0) },
    ]);

    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    // Local file header signature PK\x03\x04
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    // UTF-8 flag bit 11 set
    expect(view.getUint16(6, true) & 0x0800).toBe(0x0800);
    const method = view.getUint16(8, true);
    expect([0, 8]).toContain(method);
    const crc = view.getUint32(14, true);
    expect(crc).toBe(helpers.crc32(rawBytes));
    const compSize = view.getUint32(18, true);
    const uncompSize = view.getUint32(22, true);
    expect(uncompSize).toBe(rawBytes.length);
    const nameLen = view.getUint16(26, true);
    const decodedName = new TextDecoder('utf-8').decode(zip.subarray(30, 30 + nameLen));
    expect(decodedName).toBe('Заметки/тест.md');

    const payload = zip.subarray(30 + nameLen, 30 + nameLen + compSize);
    const extracted = method === 8 ? zlib.inflateRawSync(payload) : Buffer.from(payload);
    expect(extracted.toString('utf8')).toBe(noteText);

    // End of central directory signature at tail
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(zip.length - 12, true)).toBe(1);
  });

  test('createZipBackup packs notes-only, uploads to _backups/<vault>, and prunes old archives', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-22T12:00:00Z'));
    const plugin = createPlugin({
      settings: {
        remoteBasePath: 'app:/',
        vaultFolderName: 'TestVault',
        backupScope: 'notes-only',
        backupKeepCount: 2,
      },
    });
    const mdFile = makeTFile('note.md');
    const pngFile = makeTFile('img.png');
    plugin.listLocalFilesInScope = jest.fn(() => [
      { rel: 'note.md', ext: 'md', size: 11, mtime: 1000, tfile: mdFile },
      { rel: 'img.png', ext: 'png', size: 50, mtime: 1000, tfile: pngFile },
    ]);
    plugin.app.vault.readBinary = jest.fn().mockResolvedValue(new TextEncoder().encode('hello world'));
    plugin.ydEnsureFolder = jest.fn().mockResolvedValue();
    plugin.ydGetUploadHref = jest.fn().mockResolvedValue('https://uploader.disk.yandex.ru/upload');
    plugin.http = jest.fn().mockResolvedValue({});
    plugin.ydGetResource = jest.fn().mockResolvedValue({
      _embedded: {
        items: [
          { type: 'file', name: 'TestVault-2026-12-22-12-00-00.zip', path: 'app:/_backups/TestVault/TestVault-2026-12-22-12-00-00.zip' },
          { type: 'file', name: 'TestVault-2026-12-21-12-00-00.zip', path: 'app:/_backups/TestVault/TestVault-2026-12-21-12-00-00.zip' },
          { type: 'file', name: 'TestVault-2026-12-20-12-00-00.zip', path: 'app:/_backups/TestVault/TestVault-2026-12-20-12-00-00.zip' },
          { type: 'file', name: 'readme.txt', path: 'app:/_backups/TestVault/readme.txt' },
        ],
      },
    });
    plugin.ydDelete = jest.fn().mockResolvedValue();

    const res = await plugin.createZipBackup();

    expect(res).toMatchObject({
      fileName: 'TestVault-2026-12-22-12-00-00.zip',
      remoteZipPath: 'app:/_backups/TestVault/TestVault-2026-12-22-12-00-00.zip',
      filesCount: 1,
      pruned: 1,
    });
    expect(plugin.ydEnsureFolder).toHaveBeenCalledWith('app:/_backups/TestVault');
    expect(plugin.http).toHaveBeenCalledWith(
      'PUT',
      'https://uploader.disk.yandex.ru/upload',
      expect.objectContaining({ contentType: 'application/zip' }),
    );
    expect(plugin.ydDelete).toHaveBeenCalledTimes(1);
    expect(plugin.ydDelete).toHaveBeenCalledWith('app:/_backups/TestVault/TestVault-2026-12-20-12-00-00.zip', false);
  });
});
