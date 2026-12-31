/**
 * A small stand-in for react-native-reanimated under Jest. The mock the package ships fails to
 * load in this version (it needs a CSS event handler JSReanimated doesn't have), so screens that
 * animate would otherwise crash in tests. Animations simply jump to their end values here.
 */
import { Image, ScrollView, Text, View } from 'react-native';

type Chain = { [k: string]: (...args: unknown[]) => Chain };
function chain(): Chain {
  const target: Chain = {};
  // Builder calls like FadeIn.duration(200).springify() keep returning a builder.
  return new Proxy(target, {
    get: (_t, key) => (typeof key === 'string' && key !== 'then' && key !== '$$typeof' && key !== 'toJSON' ? () => chain() : undefined),
  });
}

const identity = <T,>(v: T) => v;
const noop = () => {};

const Animated = {
  View,
  Text,
  Image,
  ScrollView,
  createAnimatedComponent: identity,
};

export default Animated;
export { Image, ScrollView, Text, View };
export const createAnimatedComponent = identity;
export const useSharedValue = <T,>(v: T) => ({ value: v, get: () => v, set: noop });
export const useAnimatedStyle = (fn: () => object) => fn();
export const useAnimatedProps = (fn: () => object) => fn();
export const useDerivedValue = (fn: () => unknown) => ({ value: fn() });
export const useAnimatedReaction = noop;
export const withTiming = identity;
export const withSpring = identity;
export const withDelay = (_: number, v: unknown) => v;
export const withRepeat = identity;
export const withSequence = (...v: unknown[]) => v[v.length - 1];
export const cancelAnimation = noop;
export const runOnJS = identity;
export const runOnUI = identity;
export const interpolate = (v: number) => v;
export const Extrapolation = { CLAMP: 'clamp', EXTEND: 'extend', IDENTITY: 'identity' };
export const Easing = new Proxy({}, { get: () => () => identity });
export const FadeIn = chain();
export const FadeOut = chain();
export const FadeInDown = chain();
export const FadeInUp = chain();
export const FadeOutUp = chain();
export const FadeOutDown = chain();
export const ZoomIn = chain();
export const ZoomOut = chain();
export const SlideInDown = chain();
export const SlideOutDown = chain();
export const LinearTransition = chain();
// Used by react-native-gesture-handler's hooks.
export const isSharedValue = (v: unknown) => typeof v === 'object' && v !== null && 'value' in v && 'get' in v;
export const useEvent = () => noop;
export const useHandler = () => ({ context: {}, doDependenciesDiffer: false, useWeb: false });
export const useComposedEventHandler = () => noop;
export const setGestureState = noop;
