import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { router } from 'expo-router';
import { Alert } from 'react-native';

import { DeviceStorage } from '../deviceStorage';
import { currentContents, fileEntry, kindOf, openEntry } from '../preview';
import { currentViewer } from '../viewer';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const file = (name: string) => fileEntry(`/storage/emulated/0/Download/${name}`, 10, 1);

describe('seeing a file before deleting it', () => {
  const push = jest.mocked(router.push);
  const openFile = jest.spyOn(DeviceStorage, 'openFile');
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  beforeEach(() => {
    push.mockClear();
    openFile.mockReset().mockReturnValue(true);
    alert.mockClear();
  });

  test('audio, photos and videos open in the viewer, on the right one, and can be ticked there', () => {
    const list = [file('a b#1.pdf'), file('song.mp3'), file('voice 1.opus'), file('clip.mp4')];
    const toggle = jest.fn();
    openEntry(list[2], list, { isOn: () => false, toggle });
    expect(push).toHaveBeenCalledWith('/viewer');
    const v = currentViewer()!;
    expect(v.items.map((i) => i.filename)).toEqual(['song.mp3', 'voice 1.opus', 'clip.mp4']);
    expect(v.index).toBe(1);
    expect(v.items[1].id).toBe('file:///storage/emulated/0/Download/voice%201.opus');
    v.pick!.toggle(v.items[1].id);
    expect(toggle).toHaveBeenCalledWith(list[2].path);
  });

  test('documents open in another app, and it says so when none can', () => {
    const doc = file('bill.pdf');
    openEntry(doc, [doc]);
    expect(openFile).toHaveBeenCalledWith(doc.path);
    expect(alert).not.toHaveBeenCalled();
    openFile.mockReturnValue(false);
    openEntry(doc, [doc]);
    expect(alert).toHaveBeenCalledTimes(1);
  });

  test('folders and ZIPs are listed; files inside a ZIP do not open', () => {
    const zip = file('photos.zip');
    openEntry(zip, [zip]);
    expect(push).toHaveBeenCalledWith('/contents');
    expect(currentContents()!.source).toBe(zip.path);
    push.mockClear();
    openEntry({ ...file('x.jpg'), zipped: true }, []);
    expect(push).not.toHaveBeenCalled();
  });

  test('an installer is described, never launched', async () => {
    const apk = file('app.apk');
    openEntry(apk, [apk]);
    await new Promise<void>((r) => setImmediate(() => r()));
    expect(openFile).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalled();
  });

  test('knows types by extension', () => {
    expect(['A.JPG', 'x.opus', 'y.docx', 'z.tar.gz', 'w.xapk', 'noext'].map(kindOf)).toEqual(['image', 'audio', 'document', 'archive', 'apk', 'other']);
  });
});
