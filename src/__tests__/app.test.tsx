import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Alert } from 'react-native';

// ---- native module mocks -------------------------------------------------
const DAY = 86400000;
const NOW = Date.now();
const mockAssets = Array.from({ length: 40 }, (_, i) => ({
  id: `content://media/external/images/media/${i + 1}`,
  filename: i % 7 === 0 ? `Screenshot_${i}.png` : `IMG_${i}.jpg`,
  mediaType: i % 9 === 0 ? 'video' : 'image',
  width: 4000,
  height: 3000,
  duration: i % 9 === 0 ? 12000 : null,
  creationTime: NOW - i * 9 * DAY,
  modificationTime: NOW - i * 9 * DAY,
  isFavorite: false,
}));

const mockFiles: Record<string, string> = {};

jest.mock('expo-media-library', () => {
  class Query {
    within() { return this; }
    orderBy() { return this; }
    album() { return this; }
    limit() { return this; }
    offset() { return this; }
    async exeForMetadata() { if (process.env.HANG_LIB) return new Promise(() => {}); return process.env.EMPTY_LIB ? [] : mockAssets; }
  }
  class Asset {
    id: string;
    constructor(id: string) { this.id = id; }
    async getUri() { return `file:///data/${this.id.split('/').pop()}.jpg`; }
    async getIsInCloud() { return false; }
    async getMediaSubtypes() { return []; }
    static async delete() {}
    static async create() { return new Asset('content://new'); }
  }
  class Album {
    id: string;
    constructor(id: string) { this.id = id; }
    static async getAlbumsMetadata() { return [{ id: '1', title: 'Screenshots' }]; }
  }
  const granted = { granted: true, status: 'granted', canAskAgain: true, expires: 'never', accessPrivileges: 'all' };
  return {
    Query, Asset, Album,
    AssetField: { MEDIA_TYPE: 'mediaType', CREATION_TIME: 'creationTime', MODIFICATION_TIME: 'modificationTime' },
    MediaType: { IMAGE: 'image', VIDEO: 'video', AUDIO: 'audio', UNKNOWN: 'unknown' },
    MediaSubtype: { SCREENSHOT: 'screenshot', LIVE_PHOTO: 'livePhoto', HIGH_FRAME_RATE: 'highFrameRate' },
    getPermissionsAsync: async () => granted,
    requestPermissionsAsync: async () => granted,
    presentPermissionsPicker: async () => {},
    addListener: () => ({ remove() {} }),
  };
});

jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : (p as { uri: string }).uri)).join('/');
    }
    get exists() { return this.uri in mockFiles; }
    get size() { return 2_500_000; }
    textSync() { if (!(this.uri in mockFiles)) throw new Error('nope'); return mockFiles[this.uri]; }
    write(s: string) { return new Promise<void>((r) => setTimeout(() => { mockFiles[this.uri] = s; r(); }, 0)); }
    writeSync(s: string) { mockFiles[this.uri] = s; }
    create() { mockFiles[this.uri] = ''; }
    delete() { delete mockFiles[this.uri]; }
    moveSync(t: File) { mockFiles[t.uri] = mockFiles[this.uri]; delete mockFiles[this.uri]; }
    move(t: File) { this.moveSync(t); }
  }
  return {
    File,
    Paths: { document: { uri: 'file:///doc' }, cache: { uri: 'file:///cache' }, totalDiskSpace: 128e9, availableDiskSpace: 20e9 },
  };
});

jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: () => ({ resize() { return this; }, renderAsync: async () => ({ saveAsync: async () => ({ uri: 'file:///x.png', width: 32, height: 32 }), release() {} }), release() {} }) },
  SaveFormat: { PNG: 'png', JPEG: 'jpeg' },
}));

// Progress screens use shared values and animated styles (see reanimatedMock for why it's ours).
// expo-router's test helpers re-mock Reanimated from 'react-native-reanimated/mock', so both point here.
jest.mock('react-native-reanimated', () => jest.requireActual('./reanimatedMock'));
jest.mock('react-native-reanimated/mock', () => jest.requireActual('./reanimatedMock'));

jest.mock('@expo-google-fonts/space-grotesk', () => ({
  useFonts: () => [true, null],
  SpaceGrotesk_600SemiBold: 1,
  SpaceGrotesk_700Bold: 2,
}));

// ---------------------------------------------------------------------------

const APP = `${process.cwd()}/src/app`;

function realErrors(spy: { mock: { calls: unknown[][] } }) {
  return spy.mock.calls.map((c) => String(c[0]).slice(0, 300)).filter((m) => !m.includes('act('));
}

describe('app smoke test', () => {
  beforeEach(() => {
    delete process.env.HANG_LIB;
    delete process.env.EMPTY_LIB;
    for (const k of Object.keys(mockFiles)) delete mockFiles[k];
    mockFiles['file:///doc/state.json'] = JSON.stringify({ version: 1, onboarded: true });
  });

  test('loads the library and every tab opens without errors', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderRouter(APP, { initialUrl: '/' });
    await waitFor(() => expect(screen.getByText(/40 photos & videos/)).toBeTruthy(), { timeout: 8000 });

    const expectations: [string, RegExp][] = [
      ['Gallery', /Select month/],
      ['Swipe', /Pick a deck/],
      ['Tools', /Quick ways to win back space/],
      ['Trophies', /badges earned/],
      ['Home', /40 photos & videos/],
    ];
    for (const [tab, text] of expectations) {
      await act(async () => {
        fireEvent.press(screen.getByLabelText(tab));
      });
      await waitFor(() => expect(screen.getAllByText(text).length).toBeGreaterThan(0));
    }
    screen.unmount();
    spy.mockRestore();
    expect(realErrors(spy)).toEqual([]);
  }, 30000);

  test('every tool screen opens without errors', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const screens: [string, RegExp][] = [
      ['/review/blurry', /Blurry photos/],
      ['/review/accidental', /Accidental shots/],
      ['/review/biggest', /Biggest files/],
      ['/review/chat', /Chat app media/],
      ['/review/downloads', /Downloaded media/],
      ['/review/recordings', /Screen recordings/],
      ['/review/oldVideos', /Old videos/],
      ['/review/screenshots', /Screenshots/],
      ['/review/similar', /Similar photos/],
      ['/review/duplicates', /Duplicates/],
      ['/compressing', /Nothing is being compressed/],
      ['/compress', /Biggest photos/],
      ['/cleanup', /Smart Cleanup/],
      ['/history', /Cleanup history/],
      ['/report', /No report yet/],
      ['/contents', /Nothing inside/],
      ['/settings', /Weekly reminder|Empty old trash/],
      ['/trash', /Trash/],
      ['/apps', /Apps/],
      ['/files', /Files/],
    ];
    for (const [url, text] of screens) {
      await renderRouter(APP, { initialUrl: url });
      await waitFor(() => expect(screen.getAllByText(text).length).toBeGreaterThan(0), { timeout: 8000 });
      await act(async () => {
        screen.unmount();
      });
    }
    spy.mockRestore();
    expect(realErrors(spy)).toEqual([]);
  }, 60000);

  test('biggest files can be sorted and selected', async () => {
    await renderRouter(APP, { initialUrl: '/review/biggest' });
    await waitFor(() => expect(screen.getByLabelText('Sort by Newest')).toBeTruthy(), { timeout: 8000 });
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Sort by Newest'));
    });
    await act(async () => {
      fireEvent.press(screen.getByText('Select all'));
    });
    await waitFor(() => expect(screen.getByText(/Move \d+ to trash/)).toBeTruthy());
    screen.unmount();
  }, 30000);

  test('gallery: select a month, then move it to the trash', async () => {
    await renderRouter(APP, { initialUrl: '/gallery' });
    await waitFor(() => expect(screen.getAllByText('Select month').length).toBeGreaterThan(0), { timeout: 8000 });
    await act(async () => {
      fireEvent.press(screen.getAllByText('Select month')[0]);
    });
    await waitFor(() => expect(screen.getByText(/\d+ selected/)).toBeTruthy());
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await act(async () => {
      fireEvent.press(screen.getByText('Delete'));
    });
    const buttons = alert.mock.calls[0][2]!;
    expect(buttons.map((b) => b.text)).toEqual(['Cancel', 'Delete forever', 'Move to trash']);
    await act(async () => {
      buttons[2].onPress?.();
    });
    alert.mockRestore();
    await waitFor(() => expect(screen.queryByText(/\d+ selected/)).toBeNull());
    await act(async () => {
      screen.unmount();
    });
    expect(JSON.parse(mockFiles['file:///doc/state.json']).trash.length).toBeGreaterThan(0);
  }, 30000);

  test('gallery: tapping a photo opens the viewer', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderRouter(APP, { initialUrl: '/gallery' });
    await waitFor(() => expect(screen.getByLabelText('Photo IMG_1.jpg')).toBeTruthy(), { timeout: 8000 });
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Photo IMG_1.jpg'));
    });
    await waitFor(() => expect(screen.getByLabelText('Close')).toBeTruthy());
    expect(screen.getAllByText(/IMG_1\.jpg|of 40/).length).toBeGreaterThan(0);
    await act(async () => {
      screen.unmount();
    });
    spy.mockRestore();
    expect(realErrors(spy)).toEqual([]);
  }, 30000);

  test('tabs still work while the library is loading', async () => {
    process.env.HANG_LIB = '1';
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderRouter(APP, { initialUrl: '/' });
    await waitFor(() => expect(screen.getByText('Keep or Toss')).toBeTruthy());
    for (const tab of ['Gallery', 'Swipe', 'Tools', 'Trophies', 'Home']) {
      await act(async () => {
        fireEvent.press(screen.getByLabelText(tab));
      });
    }
    screen.unmount();
    spy.mockRestore();
    expect(realErrors(spy)).toEqual([]);
  }, 30000);

  test('the next launch shows the cached library right away', async () => {
    await renderRouter(APP, { initialUrl: '/' });
    await waitFor(() => expect(screen.getByText(/40 photos & videos/)).toBeTruthy(), { timeout: 8000 });
    // Unmounting flushes pending writes, like the app going to the background.
    await act(async () => {
      screen.unmount();
    });
    expect(mockFiles['file:///doc/library.json']).toBeTruthy();

    // Second launch: the native query never answers, but the cache is shown immediately.
    process.env.HANG_LIB = '1';
    await renderRouter(APP, { initialUrl: '/' });
    await waitFor(() => expect(screen.getByText(/40 photos & videos/)).toBeTruthy());
    screen.unmount();
  }, 30000);
});
