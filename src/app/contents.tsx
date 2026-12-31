import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, View } from 'react-native';

import { FileRow, ROW } from '@/components/FileRow';
import { Button, EmptyState, Header, Screen } from '@/components/ui';
import { DeviceStorage } from '@/lib/deviceStorage';
import { formatCount } from '@/lib/format';
import { currentContents, kindOf, openElsewhere, openEntry, shortFolder, type Entry } from '@/lib/preview';
import { useTheme } from '@/lib/theme';

/** What's inside a folder or ZIP, or a list of things about to be cleaned. Look only: nothing is deleted here. */
export default function Contents() {
  const c = useTheme();
  const [session] = useState(currentContents);
  const path = typeof session?.source === 'string' ? session.source : null;
  const [entries, setEntries] = useState<Entry[] | null>(() => (Array.isArray(session?.source) ? session.source : path ? null : []));
  const [total, setTotal] = useState(entries?.length ?? 0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!path) return;
    let alive = true;
    DeviceStorage.listInside(path)
      .then((r) => {
        if (!alive) return;
        setTotal(r.total);
        setEntries(
          r.entries.map((e) => ({ ...e, kind: kindOf(e.name), folder: e.zipped ? e.path.split('/').slice(0, -1).join('/') || 'In this ZIP' : shortFolder(e.path) }))
        );
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [path]);

  const shown = entries?.length ?? 0;
  const zip = !!path && /\.zip$/i.test(path);
  return (
    <Screen padded={false}>
      <View style={{ paddingHorizontal: 20 }}>
        <Header
          title={session?.title ?? 'Contents'}
          subtitle={entries ? `${formatCount(total)} item${total === 1 ? '' : 's'}${shown < total ? `, first ${formatCount(shown)} shown` : ''}` : undefined}
        />
      </View>
      {failed ? (
        <EmptyState
          icon="folder"
          title="Couldn't look inside"
          body="It may be damaged, password-protected or already gone."
          action={zip ? <Button label="Open with another app" onPress={() => openElsewhere(path)} /> : undefined}
        />
      ) : entries ? (
        <FlatList
          data={entries}
          keyExtractor={(e, i) => `${i}:${e.path}`}
          renderItem={({ item }) => <FileRow entry={item} onOpen={(e) => openEntry(e, entries)} />}
          getItemLayout={(_, index) => ({ length: ROW, offset: ROW * index, index })}
          ListEmptyComponent={<EmptyState icon="folder" title="Nothing inside" body={path ? shortFolder(`${path}/`) : 'There is nothing to show.'} />}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, flexGrow: 1 }}
        />
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={c.accent} />
        </View>
      )}
    </Screen>
  );
}
