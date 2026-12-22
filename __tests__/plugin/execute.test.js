jest.mock('obsidian');

const { createPlugin, makeTFile } = require('../../tests/testUtils');

describe('executePlan', () => {
  beforeEach(() => {
    jest.useRealTimers();
  });

  function makePlugin() {
    const plugin = createPlugin();
    plugin.runWithConcurrency = jest.fn(async (items, limit, task) => {
      for (const item of items) {
        await task(item);
      }
    });
    plugin.uploadLocalFile = jest.fn().mockResolvedValue();
    plugin.downloadRemoteFile = jest.fn().mockResolvedValue();
    plugin.resolveConflictByDuplication = jest.fn().mockResolvedValue();
    plugin.ydDelete = jest.fn().mockResolvedValue();
    plugin.app.vault.delete = jest.fn().mockResolvedValue();
    plugin.saveSettings = jest.fn().mockResolvedValue();
    plugin.getRemoteBase = jest.fn(() => 'disk:/Remote');
    plugin.allowRemoteItem = jest.fn(() => true);
    plugin.ydListFolderRecursive = jest.fn();
    plugin.ydGetFileMeta = jest.fn().mockResolvedValue(null);
    return plugin;
  }

  test('recomputes index and saves settings after upload', async () => {
    const plugin = makePlugin();
    const tfile = makeTFile('note.md');
    const plan = [{ type: 'upload', rel: 'note.md', from: { tfile, mtime: 2000, size: 10 }, toAbs: 'disk:/Remote/note.md' }];
    const remoteMap = new Map();

    plugin.listLocalFilesInScope = jest.fn(() => [{ rel: 'note.md', mtime: 2000, size: 10, tfile }]);
    plugin.ydListFolderRecursive.mockResolvedValue([
      {
        rel: 'note.md',
        path: 'disk:/Remote/note.md',
        modified: '2024-01-01T00:00:02.000Z',
        revision: 'rev1',
        size: 10,
      },
    ]);

    await plugin.executePlan(plan, remoteMap);

    expect(plugin.uploadLocalFile).toHaveBeenCalledWith('note.md', tfile, 'disk:/Remote/note.md');
    expect(plugin.ydListFolderRecursive).toHaveBeenCalledWith('disk:/Remote');
    expect(plugin.index.files['note.md']).toMatchObject({
      localMtime: 2000,
      localSize: 10,
      remoteRevision: 'rev1',
    });
    expect(plugin.index.lastSyncAt).toBeTruthy();
    expect(plugin.saveSettings).toHaveBeenCalled();
  });

  test('uses provided remoteMap without re-fetching', async () => {
    const plugin = makePlugin();
    const tfile = makeTFile('note2.md');
    const plan = [];
    const remoteEntry = {
      rel: 'note2.md',
      path: 'disk:/Remote/note2.md',
      modified: '2024-01-01T01:00:00.000Z',
      revision: 'rev2',
    };
    const remoteMap = new Map([[remoteEntry.rel, remoteEntry]]);

    plugin.listLocalFilesInScope = jest.fn(() => [{ rel: 'note2.md', mtime: 3000, size: 5, tfile }]);

    await plugin.executePlan(plan, remoteMap);

    expect(plugin.ydListFolderRecursive).not.toHaveBeenCalled();
    expect(plugin.index.files['note2.md']).toMatchObject({
      localMtime: 3000,
      remoteRevision: 'rev2',
    });
  });

  test('handles local and remote deletions', async () => {
    const plugin = makePlugin();
    const tfile = makeTFile('old.md');
    const plan = [
      { type: 'local-delete', rel: 'old.md', tfile },
      { type: 'remote-delete', rel: 'remote.md', abs: 'disk:/Remote/remote.md' },
    ];
    const remoteMap = new Map([
      ['old.md', { rel: 'old.md', path: 'disk:/Remote/old.md', modified: '2024-01-01T00:00:00Z', revision: 'r1' }],
      ['remote.md', { rel: 'remote.md', path: 'disk:/Remote/remote.md', modified: '2024-01-01T00:00:00Z', revision: 'r1' }],
    ]);

    plugin.listLocalFilesInScope = jest.fn(() => []);
    plugin.ydListFolderRecursive.mockResolvedValue([]);

    await plugin.executePlan(plan, remoteMap);

    expect(plugin.app.vault.delete).toHaveBeenCalledWith(tfile);
    expect(plugin.ydDelete).toHaveBeenCalledWith('disk:/Remote/remote.md', false);
  });

  test('failed upload preserves previous index entry so it retries on next sync', async () => {
    const plugin = makePlugin();
    plugin.runWithConcurrency = jest.fn(async (items, limit, task) => {
      for (const item of items) {
        try { await task(item); } catch (_) { /* simulate runWithConcurrency catching error */ }
      }
    });
    const tfile = makeTFile('note.md');
    const prevEntry = { localMtime: 1000, localSize: 5, remoteModified: 1000, remoteRevision: 'r1' };
    plugin.index.files['note.md'] = prevEntry;
    plugin.uploadLocalFile.mockRejectedValueOnce(new Error('network error'));

    const plan = [{ type: 'upload', rel: 'note.md', from: { tfile, mtime: 2000, size: 10 }, toAbs: 'disk:/Remote/note.md' }];
    const remoteMap = new Map([['note.md', { rel: 'note.md', path: 'disk:/Remote/note.md', modified: new Date(1000).toISOString(), revision: 'r1' }]]);

    plugin.listLocalFilesInScope = jest.fn(() => [{ rel: 'note.md', mtime: 2000, size: 10, tfile }]);

    await plugin.executePlan(plan, remoteMap);

    expect(plugin.index.files['note.md']).toEqual(prevEntry);
    expect(plugin.ydListFolderRecursive).not.toHaveBeenCalled();
  });

  test('failed remote-delete preserves previous index entry to avoid resurrecting file', async () => {
    const plugin = makePlugin();
    const prevEntry = { localMtime: 1000, localSize: 5, remoteModified: 1000, remoteRevision: 'r1' };
    plugin.index.files['gone.md'] = prevEntry;
    plugin.ydDelete.mockRejectedValueOnce(new Error('500'));

    const plan = [{ type: 'remote-delete', rel: 'gone.md', abs: 'disk:/Remote/gone.md' }];
    const remoteMap = new Map([['gone.md', { rel: 'gone.md', path: 'disk:/Remote/gone.md', modified: new Date(1000).toISOString(), revision: 'r1' }]]);

    plugin.listLocalFilesInScope = jest.fn(() => []);

    await plugin.executePlan(plan, remoteMap);

    expect(plugin.index.files['gone.md']).toEqual(prevEntry);
  });

  test('uses targeted ydGetFileMeta instead of full rescan after small upload', async () => {
    const plugin = makePlugin();
    const tfile = makeTFile('fast.md');
    plugin.ydGetFileMeta = jest.fn().mockResolvedValue({
      rel: 'fast.md',
      path: 'disk:/Remote/fast.md',
      modified: '2024-05-01T00:00:00.000Z',
      revision: 'rev-fast',
      size: 12,
    });
    const plan = [{ type: 'upload', rel: 'fast.md', from: { tfile, mtime: 5000, size: 12 }, toAbs: 'disk:/Remote/fast.md' }];
    const remoteMap = new Map();

    plugin.listLocalFilesInScope = jest.fn(() => [{ rel: 'fast.md', mtime: 5000, size: 12, tfile }]);

    await plugin.executePlan(plan, remoteMap);

    expect(plugin.ydGetFileMeta).toHaveBeenCalledWith('disk:/Remote/fast.md', 'fast.md');
    expect(plugin.ydListFolderRecursive).not.toHaveBeenCalled();
    expect(plugin.index.files['fast.md']).toMatchObject({
      localMtime: 5000,
      remoteRevision: 'rev-fast',
    });
  });

  test('executes remote-move via ydMove and updates index without full rescan', async () => {
    const plugin = makePlugin();
    const tfile = makeTFile('renamed.md');
    plugin.ydEnsureFolder = jest.fn().mockResolvedValue();
    plugin.ydMove = jest.fn().mockResolvedValue();
    plugin.ydGetFileMeta = jest.fn().mockResolvedValue({
      rel: 'renamed.md',
      path: 'disk:/Remote/renamed.md',
      modified: '2024-05-02T00:00:00.000Z',
      revision: 'rev-moved',
      size: 10,
    });
    plugin._pendingRenames = new Map([['renamed.md', 'old.md']]);

    const plan = [{
      type: 'remote-move',
      rel: 'renamed.md',
      fromRel: 'old.md',
      fromAbs: 'disk:/Remote/old.md',
      toAbs: 'disk:/Remote/renamed.md',
      from: { tfile, mtime: 3000, size: 10 },
    }];
    const remoteMap = new Map([['old.md', { rel: 'old.md', path: 'disk:/Remote/old.md', modified: '2024-05-01T00:00:00.000Z', revision: 'r1' }]]);
    plugin.listLocalFilesInScope = jest.fn(() => [{ rel: 'renamed.md', mtime: 3000, size: 10, tfile }]);

    await plugin.executePlan(plan, remoteMap);

    expect(plugin.ydMove).toHaveBeenCalledWith('disk:/Remote/old.md', 'disk:/Remote/renamed.md', true);
    expect(plugin._pendingRenames.has('renamed.md')).toBe(false);
    expect(plugin.ydListFolderRecursive).not.toHaveBeenCalled();
    expect(plugin.index.files['renamed.md']).toMatchObject({ remoteRevision: 'rev-moved' });
    expect(plugin.index.files['old.md']).toBeUndefined();
  });
});
