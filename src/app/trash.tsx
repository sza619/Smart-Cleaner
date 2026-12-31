import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, useWindowDimensions, View } from 'react-native';

import { SelectThumb } from '@/components/SelectThumb';
import { SortBar, useSort } from '@/components/SortBar';
import { Button, Card, EmptyState, Header, Row, Screen, T, useHaptics } from '@/components/ui';
import { formatBytes, formatCount } from '@/lib/format';
import { sortBy } from '@/lib/sort';
import { expiredTrash } from '@/lib/state';
import { useActions, useLibrary, usePersisted } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import type { LibItem } from '@/lib/types';
import { useEmptyTrash } from '@/lib/useEmptyTrash';
import { useNow } from '@/lib/useNow';
import { openViewer } from '@/lib/viewer';

const COLS = 3;
const GAP = 6;

export default function Trash() {
  const c = useTheme();
  const state = usePersisted();
  const { byId } = useLibrary();
  const now = useNow();
  const { restore } = useActions();
  const haptic = useHaptics();
  const empty = useEmptyTrash();
  const { width } = useWindowDimensions();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [sort, setSort] = useSort('trash', 'newest');

  // Items deleted outside the app are skipped (they are dropped on the next empty).
  const entries = useMemo(() => {
    const out: { item: LibItem; bytes: number; frees: number }[] = [];
    for (let i = state.trash.length - 1; i >= 0; i--) {
      const t = state.trash[i];
      const item = byId.get(t.id);
      if (item) out.push({ item, bytes: t.bytes, frees: Math.max(0, t.bytes - (t.copyBytes ?? 0)) });
    }
    return sortBy(out, sort, (e) => e.bytes, (e) => e.item.created);
  }, [state.trash, byId, sort]);

  // Drop selections that are no longer in the trash.
  const live = useMemo(() => {
    const ids = new Set(entries.map((e) => e.item.id));
    return new Set([...selected].filter((id) => ids.has(id)));
  }, [entries, selected]);

  const totalBytes = useMemo(() => entries.reduce((a, e) => a + e.frees, 0), [entries]);
  const selBytes = useMemo(() => entries.reduce((a, e) => a + (live.has(e.item.id) ? e.frees : 0), 0), [entries, live]);

  // Items that have been here for 30 days or more.
  const expired = useMemo(() => {
    const ids = new Set(expiredTrash(state.trash, now).map((t) => t.id));
    const list = entries.filter((e) => ids.has(e.item.id));
    return { ids: list.map((e) => e.item.id), bytes: list.reduce((a, e) => a + e.frees, 0) };
  }, [state.trash, entries, now]);

  const latest = useRef(entries);
  useEffect(() => {
    latest.current = entries;
  }, [entries]);
  const open = useCallback((id: string) => {
    const items = latest.current.map((e) => e.item);
    openViewer({ items, index: items.findIndex((i) => i.id === id), mode: 'trash' });
  }, []);

  const toggle = useCallback(
    (id: string) => {
      haptic('select');
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [haptic]
  );

  const size = Math.floor((width - 40 - GAP * (COLS - 1)) / COLS);
  const hasSel = live.size > 0;

  const doRestore = (ids: string[]) => {
    restore(ids);
    haptic('light');
    setSelected(new Set());
  };

  return (
    <Screen
      padded={false}
      footer={
        entries.length === 0 ? undefined : hasSel ? (
          <Row gap={10}>
            <Button label={`Restore ${live.size}`} kind="secondary" icon="restore" style={{ flex: 1 }} onPress={() => doRestore([...live])} />
            <Button
              label={`Delete ${live.size}`}
              kind="danger"
              icon="trash"
              style={{ flex: 1 }}
              loading={empty.busy}
              onPress={() => empty.run(live.size, selBytes, [...live])}
            />
          </Row>
        ) : (
          <Button
            label={`Empty trash · ${formatBytes(totalBytes)}`}
            kind="danger"
            icon="trash"
            loading={empty.busy}
            onPress={() => empty.run(entries.length, totalBytes)}
          />
        )
      }
    >
      <View style={{ paddingHorizontal: 20 }}>
        <Header
          title="Trash"
          subtitle={entries.length ? `${formatCount(entries.length)} items · ${formatBytes(totalBytes)}` : undefined}
          right={
            entries.length ? (
              <Button
                small
                kind="ghost"
                label={hasSel ? 'Clear' : 'Restore all'}
                onPress={() => (hasSel ? setSelected(new Set()) : doRestore(entries.map((e) => e.item.id)))}
              />
            ) : undefined
          }
        />
      </View>
      {entries.length === 0 ? (
        <View style={{ flex: 1, paddingHorizontal: 20 }}>
          <EmptyState
            icon="trash"
            title={empty.freed !== null ? `${formatBytes(empty.freed)} freed` : 'Trash is empty'}
            body="Items you swipe left or pick in Tools land here first. Nothing leaves your phone until you empty the trash."
            action={<Button label="Find things to clean" icon="cards" onPress={() => router.replace('/decks')} />}
          />
        </View>
      ) : (
        <FlatList
          data={entries}
          keyExtractor={(e) => e.item.id}
          numColumns={COLS}
          columnWrapperStyle={{ gap: GAP }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 20, gap: GAP }}
          ListHeaderComponent={
            <View style={{ gap: 10, marginBottom: 10 }}>
              <SortBar value={sort} onChange={setSort} />
              {expired.ids.length ? (
                <Card tone="amber" style={{ gap: 10 }}>
                  <T variant="small" style={{ fontWeight: '700' }}>
                    {formatCount(expired.ids.length)} {expired.ids.length === 1 ? 'item has' : 'items have'} been here over 30 days
                  </T>
                  <Button
                    label={`Delete ${expired.ids.length === 1 ? 'it' : 'them'} · ${formatBytes(expired.bytes)}`}
                    small
                    kind="secondary"
                    icon="clock"
                    loading={empty.busy}
                    onPress={() => empty.run(expired.ids.length, expired.bytes, expired.ids)}
                  />
                  <T variant="caption" color={c.textSec}>
                    {state.settings.autoEmptyTrash
                      ? 'Items this old are deleted when you open the app.'
                      : 'You can have items this old deleted automatically: turn it on in Settings.'}
                  </T>
                </Card>
              ) : null}
              <T variant="caption" color={c.muted}>
                Tap items to restore or delete just those. Hold a photo to view it.
              </T>
            </View>
          }
          renderItem={({ item: e }) => (
            <SelectThumb item={e.item} size={size} bytes={e.bytes} selected={live.has(e.item.id)} onToggle={toggle} tone="accent" onOpen={open} />
          )}
          initialNumToRender={18}
          windowSize={7}
          removeClippedSubviews
        />
      )}
    </Screen>
  );
}
