jest.mock('obsidian');

const { createPlugin, makeTFile } = require('../../tests/testUtils');

function makeRemote(rel, overrides = {}) {
  const base = 'app:/TestVault';
  return Object.assign(
    {
      rel,
      path: `${base}/${rel}`,
      modified: new Date(0).toISOString(),
      revision: '1',
      size: 10,
    },
    overrides,
  );
}

describe('sync plan', () => {
  beforeEach(() => {
    jest.useRealTimers();
  });

  test('a new local file is scheduled for upload', async () => {
    const plugin = createPlugin();
    const local = { rel: 'note.md', mtime: 2000, size: 5, tfile: makeTFile('note.md') };

    plugin.listLocalFilesInScope = jest.fn(() => [local]);
    plugin.ydListFolderRecursive = jest.fn().mockResolvedValue([]);
    plugin.ydEnsureFolder = jest.fn().mockResolvedValue();
    plugin.allowRemoteItem = jest.fn(() => true);

    const { plan } = await plugin.buildPlan();

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({
      type: 'upload',
      rel: 'note.md',
      from: local,
      toAbs: plugin.remoteAbs('note.md'),
    });
  });

  test('a new remote file is scheduled for download', async () => {
    const plugin = createPlugin();
    const remote = makeRemote('todo.md', { modified: new Date(5000).toISOString() });

    plugin.listLocalFilesInScope = jest.fn(() => []);
    plugin.ydListFolderRecursive = jest.fn().mockResolvedValue([remote]);
    plugin.ydEnsureFolder = jest.fn().mockResolvedValue();
    plugin.allowRemoteItem = jest.fn(() => true);

    const { plan } = await plugin.buildPlan();

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({
      type: 'download',
      rel: 'todo.md',
      fromAbs: remote.path,
      toRel: 'todo.md',
      remote,
    });
  });

  test('duplicate-both strategy creates a conflict operation', async () => {
    const plugin = createPlugin({
      settings: { conflictStrategy: 'duplicate-both', timeSkewToleranceSec: 0 },
      index: {
        files: {
          'note.md': {
            localMtime: 1000,
            localSize: 5,
            remoteModified: new Date('2024-01-01T00:00:00.000Z').getTime(),
            remoteRevision: 'old',
          },
        },
        lastSyncAt: '2024-01-01T00:00:00.000Z',
      },
    });

    const local = { rel: 'note.md', mtime: 5000, size: 7, tfile: makeTFile('note.md') };
    const remote = makeRemote('note.md', {
      modified: '2024-02-01T00:00:00.000Z',
      revision: 'new',
    });

    plugin.listLocalFilesInScope = jest.fn(() => [local]);
    plugin.ydListFolderRecursive = jest.fn().mockResolvedValue([remote]);
    plugin.ydEnsureFolder = jest.fn().mockResolvedValue();
    plugin.allowRemoteItem = jest.fn(() => true);

    const { plan } = await plugin.buildPlan();

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ type: 'conflict', rel: 'note.md', from: local, remote });
  });

  test('newest-wins selects newer local version outside tolerance', async () => {
    const plugin = createPlugin({
      settings: { conflictStrategy: 'newest-wins', timeSkewToleranceSec: 1 },
      index: {
        files: {
          'note.md': {
            localMtime: 2000,
            localSize: 5,
            remoteModified: 1000,
            remoteRevision: 'r1',
          },
        },
      },
    });

    const local = { rel: 'note.md', mtime: 10_000, size: 5, tfile: makeTFile('note.md') };
    const remote = makeRemote('note.md', {
      modified: new Date(2000).toISOString(),
      revision: 'r2',
    });

    plugin.listLocalFilesInScope = jest.fn(() => [local]);
    plugin.ydListFolderRecursive = jest.fn().mockResolvedValue([remote]);
    plugin.ydEnsureFolder = jest.fn().mockResolvedValue();
    plugin.allowRemoteItem = jest.fn(() => true);

    const { plan } = await plugin.buildPlan();

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ type: 'upload', rel: 'note.md', from: local, toAbs: remote.path });
  });

  test('newest-wins selects remote version when cloud is fresher', async () => {
    const plugin = createPlugin({
      settings: { conflictStrategy: 'newest-wins', timeSkewToleranceSec: 0 },
      index: {
        files: {
          'note.md': {
            localMtime: 2000,
            localSize: 5,
            remoteModified: 1000,
            remoteRevision: 'r1',
          },
        },
      },
    });

    const local = { rel: 'note.md', mtime: 2000, size: 5, tfile: makeTFile('note.md') };
    const remote = makeRemote('note.md', {
      modified: new Date(5_000).toISOString(),
      revision: 'r2',
    });

    plugin.listLocalFilesInScope = jest.fn(() => [local]);
    plugin.ydListFolderRecursive = jest.fn().mockResolvedValue([remote]);
    plugin.ydEnsureFolder = jest.fn().mockResolvedValue();
    plugin.allowRemoteItem = jest.fn(() => true);

    const { plan } = await plugin.buildPlan();

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ type: 'download', rel: 'note.md', fromAbs: remote.path });
  });

  test('mirror policy deletes remote when local file is missing and remote unchanged', async () => {
    const modified = new Date('2024-01-01T00:00:00.000Z').toISOString();
    const modifiedTime = new Date(modified).getTime();
    const remote = makeRemote('archive.md', {
      modified,
      revision: 'rev1',
    });

    const plugin = createPlugin({
      index: {
        files: {
          'archive.md': {
            localMtime: 1000,
            localSize: 5,
            remoteModified: modifiedTime,
            remoteRevision: 'rev1',
          },
        },
      },
    });

    plugin.listLocalFilesInScope = jest.fn(() => []);
    plugin.ydListFolderRecursive = jest.fn().mockResolvedValue([remote]);
    plugin.ydEnsureFolder = jest.fn().mockResolvedValue();
    plugin.allowRemoteItem = jest.fn(() => true);

    const { plan } = await plugin.buildPlan();

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ type: 'remote-delete', rel: 'archive.md' });
  });

  test('mirror policy deletes local when remote file was deleted and local unchanged', async () => {
    const plugin = createPlugin({
      index: {
        files: {
          'trash.md': {
            localMtime: 2000,
            localSize: 7,
            remoteModified: 3000,
            remoteRevision: 'rev1',
          },
        },
      },
    });

    const local = { rel: 'trash.md', mtime: 2000, size: 7, tfile: makeTFile('trash.md') };

    plugin.listLocalFilesInScope = jest.fn(() => [local]);
    plugin.ydListFolderRecursive = jest.fn().mockResolvedValue([]);
    plugin.ydEnsureFolder = jest.fn().mockResolvedValue();
    plugin.allowRemoteItem = jest.fn(() => true);

    const { plan } = await plugin.buildPlan();

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ type: 'local-delete', rel: 'trash.md' });
  });

  test('upload mode with mirror propagates local deletion to cloud and never deletes locally', async () => {
    const modified = new Date('2024-01-01T00:00:00.000Z').toISOString();
    const modifiedTime = new Date(modified).getTime();
    const plugin = createPlugin({
      settings: { syncMode: 'upload', deletePolicy: 'mirror' },
      index: {
        files: {
          'deleted-locally.md': { localMtime: 1000, localSize: 5, remoteModified: modifiedTime, remoteRevision: 'r1' },
          'deleted-remotely.md': { localMtime: 2000, localSize: 7, remoteModified: modifiedTime, remoteRevision: 'r1' },
        },
      },
    });
    const localOnly = { rel: 'deleted-remotely.md', mtime: 2000, size: 7, tfile: makeTFile('deleted-remotely.md') };
    const remoteOnly = makeRemote('deleted-locally.md', { modified, revision: 'r1' });

    plugin.listLocalFilesInScope = jest.fn(() => [localOnly]);
    plugin.ydListFolderRecursive = jest.fn().mockResolvedValue([remoteOnly]);
    plugin.ydEnsureFolder = jest.fn().mockResolvedValue();
    plugin.allowRemoteItem = jest.fn(() => true);

    const { plan } = await plugin.buildPlan();

    expect(plan).toContainEqual(expect.objectContaining({ type: 'remote-delete', rel: 'deleted-locally.md' }));
    expect(plan.find((op) => op.type === 'local-delete')).toBeUndefined();
  });

  test('download mode with mirror propagates remote deletion locally and never deletes remotely', async () => {
    const modified = new Date('2024-01-01T00:00:00.000Z').toISOString();
    const modifiedTime = new Date(modified).getTime();
    const plugin = createPlugin({
      settings: { syncMode: 'download', deletePolicy: 'mirror' },
      index: {
        files: {
          'deleted-locally.md': { localMtime: 1000, localSize: 5, remoteModified: modifiedTime, remoteRevision: 'r1' },
          'deleted-remotely.md': { localMtime: 2000, localSize: 7, remoteModified: modifiedTime, remoteRevision: 'r1' },
        },
      },
    });
    const localOnly = { rel: 'deleted-remotely.md', mtime: 2000, size: 7, tfile: makeTFile('deleted-remotely.md') };
    const remoteOnly = makeRemote('deleted-locally.md', { modified, revision: 'r1' });

    plugin.listLocalFilesInScope = jest.fn(() => [localOnly]);
    plugin.ydListFolderRecursive = jest.fn().mockResolvedValue([remoteOnly]);
    plugin.ydEnsureFolder = jest.fn().mockResolvedValue();
    plugin.allowRemoteItem = jest.fn(() => true);

    const { plan } = await plugin.buildPlan();

    expect(plan).toContainEqual(expect.objectContaining({ type: 'local-delete', rel: 'deleted-remotely.md' }));
    expect(plan.find((op) => op.type === 'remote-delete')).toBeUndefined();
  });

  test('identical content by sha256 skips transfer even without index', async () => {
    const { helpers } = require('../../main.js');
    const content = new TextEncoder().encode('hello world');
    const sha256 = await helpers.computeBufferSha256(content);
    const tfile = makeTFile('same.md');
    const plugin = createPlugin({ index: { files: {}, lastSyncAt: null } });
    plugin.app.vault.readBinary = jest.fn().mockResolvedValue(content);

    const local = { rel: 'same.md', mtime: 99999, size: content.length, tfile };
    const remote = makeRemote('same.md', { size: content.length, sha256, modified: new Date(1000).toISOString() });

    plugin.listLocalFilesInScope = jest.fn(() => [local]);
    plugin.ydListFolderRecursive = jest.fn().mockResolvedValue([remote]);
    plugin.ydEnsureFolder = jest.fn().mockResolvedValue();
    plugin.allowRemoteItem = jest.fn(() => true);

    const { plan } = await plugin.buildPlan();

    expect(plan).toHaveLength(0);
  });

  test('local rename schedules remote-move instead of upload and remote-delete', async () => {
    const modified = new Date('2024-01-01T00:00:00.000Z').toISOString();
    const modifiedTime = new Date(modified).getTime();
    const plugin = createPlugin({
      index: {
        files: {
          'old.md': { localMtime: 1000, localSize: 10, remoteModified: modifiedTime, remoteRevision: 'r1' },
        },
      },
    });
    const newFile = makeTFile('new.md');
    newFile.path = 'new.md';
    plugin.onLocalEvent('rename', newFile, 'old.md');

    const local = { rel: 'new.md', mtime: 1000, size: 10, tfile: newFile };
    const remote = makeRemote('old.md', { modified, revision: 'r1', size: 10 });

    plugin.listLocalFilesInScope = jest.fn(() => [local]);
    plugin.ydListFolderRecursive = jest.fn().mockResolvedValue([remote]);
    plugin.ydEnsureFolder = jest.fn().mockResolvedValue();
    plugin.allowRemoteItem = jest.fn(() => true);

    const { plan } = await plugin.buildPlan();

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({
      type: 'remote-move',
      rel: 'new.md',
      fromRel: 'old.md',
      fromAbs: remote.path,
      toAbs: plugin.remoteAbs('new.md'),
    });
  });

  test('warns on case collision and skips illegal filenames on mobile/Windows', async () => {
    const { Platform } = require('obsidian');
    Platform.isMobile = true;
    try {
      const plugin = createPlugin();
      const badRemote = makeRemote('notes/invalid:title.md', { size: 10 });
      const upperRemote = makeRemote('notes/Note.md', { size: 10 });
      const lowerRemote = makeRemote('notes/note.md', { size: 10 });

      plugin.listLocalFilesInScope = jest.fn(() => []);
      plugin.ydListFolderRecursive = jest.fn().mockResolvedValue([badRemote, upperRemote, lowerRemote]);
      plugin.ydEnsureFolder = jest.fn().mockResolvedValue();
      plugin.allowRemoteItem = jest.fn(() => true);

      const { plan } = await plugin.buildPlan();

      expect(plan.find((op) => op.rel === 'notes/invalid:title.md')).toBeUndefined();
      expect(plugin.logWarn).toHaveBeenCalledWith(expect.stringContaining('Cross-OS case collision'));
      expect(plugin.logWarn).toHaveBeenCalledWith(expect.stringContaining('Cross-OS warning for download'));
    } finally {
      Platform.isMobile = false;
    }
  });
});
