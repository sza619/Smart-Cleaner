import { View } from 'react-native';

import { useTheme } from '@/lib/theme';
import type { IconName } from './Icon';
import { Icon } from './Icon';
import { Button, Card, IconTile, Row, T } from './ui';

/** Explains an optional permission before asking for it. Nothing is requested until the user taps the button. */
export function OptIn({
  icon,
  title,
  body,
  points,
  action,
  onAction,
  busy,
  note,
}: {
  icon: IconName;
  title: string;
  body: string;
  points: string[];
  action: string;
  onAction: () => void;
  busy?: boolean;
  note?: string;
}) {
  const c = useTheme();
  return (
    <View style={{ gap: 16, paddingTop: 12 }}>
      <View style={{ alignItems: 'center', gap: 12 }}>
        <IconTile icon={icon} color={c.accentText} bg={c.accentSoft} size={64} />
        <T variant="h1" style={{ textAlign: 'center' }}>
          {title}
        </T>
        <T variant="body" color={c.muted} style={{ textAlign: 'center' }}>
          {body}
        </T>
      </View>
      <Card style={{ gap: 12 }}>
        {points.map((p) => (
          <Row key={p} gap={10} style={{ alignItems: 'flex-start' }}>
            <Icon name="check" size={16} color={c.keep} strokeWidth={2.6} />
            <T variant="small" style={{ flex: 1 }}>
              {p}
            </T>
          </Row>
        ))}
      </Card>
      <Button label={action} icon="shield" onPress={onAction} loading={busy} />
      {note ? (
        <T variant="caption" color={c.muted} style={{ textAlign: 'center' }}>
          {note}
        </T>
      ) : null}
    </View>
  );
}
