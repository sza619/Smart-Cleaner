import { useEffect, useState } from 'react';
import { ActivityIndicator, Share, View } from 'react-native';

import { Button, Card, EmptyState, Header, Screen, T } from '@/components/ui';
import { BackgroundWork } from '@/lib/deviceStorage';
import { useTheme } from '@/lib/theme';

/** What background work did and why it stopped, in plain text to share when something goes wrong. */
export default function Report() {
  const c = useTheme();
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    BackgroundWork.workReport()
      .catch(() => '')
      .then((t) => {
        if (alive) setText(t);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (text === null) {
    return (
      <Screen>
        <Header title="Last compression report" />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={c.accent} />
        </View>
      </Screen>
    );
  }
  if (!text) {
    return (
      <Screen>
        <Header title="Last compression report" />
        <EmptyState icon="file" title="No report yet" body="After you compress something, a short log of what happened shows up here." />
      </Screen>
    );
  }
  return (
    <Screen scroll footer={<Button label="Share report" icon="share" onPress={() => Share.share({ message: text }).catch(() => undefined)} />}>
      <Header title="Last compression report" />
      <T variant="small" color={c.textSec} style={{ marginBottom: 12 }}>
        If compression stops again, share this. It holds times, counts, memory and why Android closed the app. No photos and no file names.
      </T>
      <Card>
        <T variant="caption" selectable style={{ fontFamily: 'monospace', lineHeight: 17 }}>
          {text}
        </T>
      </Card>
    </Screen>
  );
}
