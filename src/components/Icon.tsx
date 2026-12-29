import { memo } from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

export type IconName =
  | 'home' | 'cards' | 'grid' | 'trophy' | 'settings' | 'flame' | 'target' | 'copy' | 'layers'
  | 'phone' | 'video' | 'trash' | 'check' | 'star' | 'undo' | 'back' | 'chevron' | 'levelUp'
  | 'close' | 'spark' | 'eye' | 'disk' | 'crown' | 'compress' | 'calendar' | 'shuffle' | 'clock'
  | 'image' | 'play' | 'sun' | 'moon' | 'system' | 'restore' | 'lock' | 'live' | 'refresh' | 'info'
  | 'volume' | 'volumeOff' | 'blur' | 'chat' | 'download' | 'record' | 'apps' | 'folder' | 'sort' | 'file'
  | 'music' | 'archive' | 'package' | 'bolt' | 'external' | 'shield' | 'share' | 'pause' | 'broom' | 'bell' | 'gallery' | 'chart';

type Props = { name: IconName; size?: number; color: string; strokeWidth?: number; filled?: boolean };

function IconImpl({ name, size = 22, color, strokeWidth = 2, filled = false }: Props) {
  const p = { stroke: color, strokeWidth, fill: 'none', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  const fill = filled ? color : 'none';
  let body: React.ReactNode;
  switch (name) {
    case 'home':
      body = <Path {...p} d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />;
      break;
    case 'cards':
      body = (
        <>
          <Rect {...p} x={6} y={3} width={13} height={17} rx={3} />
          <Path {...p} d="M3.5 7.5v10a3 3 0 0 0 3 3" />
        </>
      );
      break;
    case 'grid':
      body = (
        <>
          <Rect {...p} x={3} y={3} width={7} height={7} rx={2} />
          <Rect {...p} x={14} y={3} width={7} height={7} rx={2} />
          <Rect {...p} x={3} y={14} width={7} height={7} rx={2} />
          <Rect {...p} x={14} y={14} width={7} height={7} rx={2} />
        </>
      );
      break;
    case 'trophy':
      body = (
        <>
          <Path {...p} d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z" />
          <Path {...p} d="M17 6h3a3 3 0 0 1-3 4M7 6H4a3 3 0 0 0 3 4" />
        </>
      );
      break;
    case 'settings':
      body = (
        <>
          <Circle {...p} cx={12} cy={12} r={3} />
          <Path {...p} d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
        </>
      );
      break;
    case 'flame':
      body = <Path {...p} fill={fill} d="M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-3 2-4 2-7 2 1 3 2 3 4" />;
      break;
    case 'target':
      body = (
        <>
          <Circle {...p} cx={12} cy={12} r={9} />
          <Circle {...p} cx={12} cy={12} r={5} />
          <Circle {...p} cx={12} cy={12} r={1} />
        </>
      );
      break;
    case 'copy':
      body = (
        <>
          <Rect {...p} x={8} y={8} width={13} height={13} rx={2} />
          <Path {...p} d="M4 16V5a1 1 0 0 1 1-1h11" />
        </>
      );
      break;
    case 'layers':
      body = (
        <>
          <Rect {...p} x={3} y={6} width={12} height={14} rx={2} />
          <Path {...p} d="M8 3h10a3 3 0 0 1 3 3v10" />
        </>
      );
      break;
    case 'phone':
      body = (
        <>
          <Rect {...p} x={6} y={2} width={12} height={20} rx={3} />
          <Path {...p} d="M10 18h4" />
        </>
      );
      break;
    case 'video':
      body = (
        <>
          <Rect {...p} x={2} y={6} width={14} height={12} rx={2} />
          <Path {...p} d="M16 10l6-3v10l-6-3" />
        </>
      );
      break;
    case 'trash':
      body = <Path {...p} d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5" />;
      break;
    case 'check':
      body = <Path {...p} d="M5 12l5 5 9-10" />;
      break;
    case 'star':
      body = <Path {...p} fill={fill} d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z" />;
      break;
    case 'undo':
      body = (
        <>
          <Path {...p} d="M3 7v6h6" />
          <Path {...p} d="M21 17a9 9 0 0 0-15-6.7L3 13" />
        </>
      );
      break;
    case 'back':
      body = <Path {...p} d="M15 18l-6-6 6-6" />;
      break;
    case 'chevron':
      body = <Path {...p} d="M9 18l6-6-6-6" />;
      break;
    case 'levelUp':
      body = (
        <>
          <Path {...p} d="M4 18l6-6 4 4 6-7" />
          <Path {...p} d="M15 9h5v5" />
        </>
      );
      break;
    case 'close':
      body = <Path {...p} d="M6 6l12 12M18 6L6 18" />;
      break;
    case 'spark':
      body = <Path {...p} fill={fill} d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />;
      break;
    case 'eye':
      body = (
        <>
          <Path {...p} d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
          <Circle {...p} cx={12} cy={12} r={3} />
        </>
      );
      break;
    case 'disk':
      body = (
        <>
          <Path {...p} d="M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z" />
          <Path {...p} d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
        </>
      );
      break;
    case 'crown':
      body = <Path {...p} fill={fill} d="M3 7l4.5 4L12 4l4.5 7L21 7l-2 12H5z" />;
      break;
    case 'compress':
      body = <Path {...p} d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />;
      break;
    case 'calendar':
      body = (
        <>
          <Rect {...p} x={3} y={5} width={18} height={16} rx={3} />
          <Path {...p} d="M8 3v4M16 3v4M3 10h18" />
        </>
      );
      break;
    case 'shuffle':
      body = <Path {...p} d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />;
      break;
    case 'clock':
      body = (
        <>
          <Circle {...p} cx={12} cy={12} r={9} />
          <Path {...p} d="M12 7v5l3 2" />
        </>
      );
      break;
    case 'image':
      body = (
        <>
          <Rect {...p} x={3} y={4} width={18} height={16} rx={3} />
          <Circle {...p} cx={9} cy={10} r={2} />
          <Path {...p} d="M21 16l-5-5-9 9" />
        </>
      );
      break;
    case 'play':
      body = <Path {...p} fill={color} d="M8 5.5v13a1 1 0 0 0 1.5.9l10-6.5a1 1 0 0 0 0-1.7l-10-6.5A1 1 0 0 0 8 5.5z" />;
      break;
    case 'sun':
      body = (
        <>
          <Circle {...p} cx={12} cy={12} r={4} />
          <Path {...p} d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </>
      );
      break;
    case 'moon':
      body = <Path {...p} d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />;
      break;
    case 'system':
      body = (
        <>
          <Rect {...p} x={3} y={4} width={18} height={12} rx={2} />
          <Path {...p} d="M8 20h8M12 16v4" />
        </>
      );
      break;
    case 'restore':
      body = (
        <>
          <Path {...p} d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <Path {...p} d="M3 3v5h5" />
        </>
      );
      break;
    case 'lock':
      body = (
        <>
          <Rect {...p} x={4} y={11} width={16} height={10} rx={2} />
          <Path {...p} d="M8 11V7a4 4 0 0 1 8 0v4" />
        </>
      );
      break;
    case 'live':
      body = (
        <>
          <Circle {...p} cx={12} cy={12} r={3} />
          <Circle {...p} cx={12} cy={12} r={6.5} />
          <Circle {...p} cx={12} cy={12} r={10} strokeDasharray="2 2.6" />
        </>
      );
      break;
    case 'refresh':
      body = (
        <>
          <Path {...p} d="M21 12a9 9 0 0 1-15.4 6.4L3 16" />
          <Path {...p} d="M3 12a9 9 0 0 1 15.4-6.4L21 8" />
          <Path {...p} d="M21 3v5h-5M3 21v-5h5" />
        </>
      );
      break;
    case 'volume':
      body = (
        <>
          <Path {...p} d="M4 9h4l5-4v14l-5-4H4z" />
          <Path {...p} d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />
        </>
      );
      break;
    case 'volumeOff':
      body = (
        <>
          <Path {...p} d="M4 9h4l5-4v14l-5-4H4z" />
          <Path {...p} d="M17 9.5l5 5M22 9.5l-5 5" />
        </>
      );
      break;
    case 'blur':
      body = (
        <>
          <Circle {...p} cx={12} cy={12} r={8.5} strokeDasharray="2.5 3" />
          <Circle {...p} cx={12} cy={12} r={4} />
        </>
      );
      break;
    case 'chat':
      body = <Path {...p} d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z" />;
      break;
    case 'download':
      body = <Path {...p} d="M12 4v11M7 10.5l5 5 5-5M5 20h14" />;
      break;
    case 'record':
      body = (
        <>
          <Rect {...p} x={3} y={5} width={18} height={14} rx={3} />
          <Circle {...p} cx={12} cy={12} r={3} fill={color} />
        </>
      );
      break;
    case 'apps':
      body = (
        <>
          <Circle {...p} cx={6.5} cy={6.5} r={2.5} />
          <Circle {...p} cx={17.5} cy={6.5} r={2.5} />
          <Circle {...p} cx={6.5} cy={17.5} r={2.5} />
          <Circle {...p} cx={17.5} cy={17.5} r={2.5} />
        </>
      );
      break;
    case 'folder':
      body = <Path {...p} d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />;
      break;
    case 'sort':
      body = <Path {...p} d="M7 4v16M3.5 16.5L7 20l3.5-3.5M17 20V4M13.5 7.5L17 4l3.5 3.5" />;
      break;
    case 'file':
      body = (
        <>
          <Path {...p} d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
          <Path {...p} d="M14 3v5h5M9 13h6M9 17h4" />
        </>
      );
      break;
    case 'music':
      body = (
        <>
          <Path {...p} d="M9 18V5l11-2v13" />
          <Circle {...p} cx={6.5} cy={18} r={2.5} />
          <Circle {...p} cx={17.5} cy={16} r={2.5} />
        </>
      );
      break;
    case 'archive':
      body = (
        <>
          <Rect {...p} x={3} y={4} width={18} height={5} rx={1.5} />
          <Path {...p} d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4" />
        </>
      );
      break;
    case 'package':
      body = (
        <>
          <Path {...p} d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
          <Path {...p} d="M4 7.5l8 4.5 8-4.5M12 12v9" />
        </>
      );
      break;
    case 'bolt':
      body = <Path {...p} fill={fill} d="M13 2L4 14h7l-1 8 9-12h-7z" />;
      break;
    case 'external':
      body = <Path {...p} d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />;
      break;
    case 'share':
      body = (
        <>
          <Circle {...p} cx={18} cy={5} r={2.6} />
          <Circle {...p} cx={6} cy={12} r={2.6} />
          <Circle {...p} cx={18} cy={19} r={2.6} />
          <Path {...p} d="M8.3 10.7l7.4-4.3M8.3 13.3l7.4 4.3" />
        </>
      );
      break;
    case 'pause':
      body = <Path {...p} d="M8 5v14M16 5v14" />;
      break;
    case 'broom':
      body = <Path {...p} d="M20 4l-8 8M9 10l5 5-4 5.5c-2.5-.5-5-3-5.500-5.500zM8 17l-2 2M11 18l-1.500 2" />;
      break;
    case 'bell':
      body = <Path {...p} d="M6 16V11a6 6 0 0 1 12 0v5l1.500 2h-15zM10 21h4" />;
      break;
    case 'gallery':
      body = (
        <>
          <Rect {...p} x={3} y={3} width={18} height={18} rx={3} />
          <Path {...p} d="M3 16l5-5 5 5 3-3 5 5" />
          <Circle {...p} cx={15.5} cy={8.5} r={1.5} />
        </>
      );
      break;
    case 'chart':
      body = <Path {...p} d="M5 20v-7M12 20V5M19 20v-10" />;
      break;
    case 'shield':
      body = <Path {...p} d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />;
      break;
    case 'info':
      body = (
        <>
          <Circle {...p} cx={12} cy={12} r={9} />
          <Path {...p} d="M12 11v6M12 7.5v.5" />
        </>
      );
      break;
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {body}
    </Svg>
  );
}

export const Icon = memo(IconImpl);
