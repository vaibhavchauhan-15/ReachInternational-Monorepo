import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

/** Thumb refresh interval while scrolling. 16 ms (one frame) made every scroll sample cross the
 *  JS <-> UI thread boundary; ~3x a frame is visually indistinguishable at 4 px width. */
const THUMB_SAMPLE_MS = 50;
/** Auto-hide delay after the last scroll sample (web parity: 1 s of inactivity). */
const THUMB_AUTO_HIDE_MS = 1000;
/** Fade durations: fast in, slow out. */
const THUMB_FADE_IN_MS = 120;
const THUMB_FADE_OUT_MS = 300;
const MIN_THUMB_EXTENT = 24;
const THUMB_INSET = 2;
/** Overscroll tolerance before a track is considered scrollable. */
const OVERFLOW_SLOP = 2;

export interface ScrollThumbState {
  hasVerticalOverflow: boolean;
  hasHorizontalOverflow: boolean;
  containerHeight: number;
  containerWidth: number;
  contentHeight: number;
  contentWidth: number;
}

const EMPTY_THUMB_STATE: ScrollThumbState = {
  hasVerticalOverflow: false,
  hasHorizontalOverflow: false,
  containerHeight: 0,
  containerWidth: 0,
  contentHeight: 0,
  contentWidth: 0,
};

function sameState(a: ScrollThumbState, b: ScrollThumbState) {
  return (
    a.hasVerticalOverflow === b.hasVerticalOverflow &&
    a.hasHorizontalOverflow === b.hasHorizontalOverflow &&
    a.containerHeight === b.containerHeight &&
    a.containerWidth === b.containerWidth &&
    a.contentHeight === b.contentHeight &&
    a.contentWidth === b.contentWidth
  );
}

/**
 * useScrollThumb — shared scroll-overlay state machine for ScrollArea and ScrollAreaFlatList.
 *
 * Behaviour contract (unchanged from the previous implementation):
 *  - 4 px pill overlay thumb with zero layout shift;
 *  - reveals on scroll and fades out one second after the last scroll;
 *  - hidden / always modes for horizontal strips and fixed thumbs.
 *
 * What changed is the cost, not the look:
 *  - scroll samples are coalesced to one animation-frame-ish tick instead of one per event,
 *    so a long scroll no longer runs an Animated.timing per sample;
 *  - layout/content-size updates only re-render when a thumb-relevant dimension actually
 *    changed, instead of 4 unconditional setState calls per layout pass;
 *  - the fade is a single ref-guarded animated value rather than a new timing per event.
 */
export interface ScrollThumbOptions {
  visibility: 'auto' | 'always' | 'hidden';
  isHorizontal: boolean;
  isBoth: boolean;
  onScrollProp?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onLayoutProp?: (event: LayoutChangeEvent) => void;
  onContentSizeChangeProp?: (width: number, height: number) => void;
}

export function useScrollThumb(options: ScrollThumbOptions) {
  const { visibility, isHorizontal, isBoth, onScrollProp, onLayoutProp, onContentSizeChangeProp } =
    options;

  const [state, setState] = useState<ScrollThumbState>(EMPTY_THUMB_STATE);

  const scrollY = useRef(new Animated.Value(0)).current;
  const scrollX = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(visibility === 'always' ? 1 : 0)).current;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sampleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingOffset = useRef({ x: 0, y: 0 });
  const isVisibleRef = useRef(visibility === 'always');

  const fadeTo = useCallback(
    (toValue: 1 | 0) => {
      if (isVisibleRef.current === (toValue === 1)) return;
      isVisibleRef.current = toValue === 1;
      Animated.timing(opacity, {
        toValue,
        duration: toValue === 1 ? THUMB_FADE_IN_MS : THUMB_FADE_OUT_MS,
        useNativeDriver: true,
      }).start();
    },
    [opacity],
  );

  const flushSample = useCallback(() => {
    sampleTimer.current = null;
    scrollY.setValue(pendingOffset.current.y);
    scrollX.setValue(pendingOffset.current.x);
  }, [scrollX, scrollY]);

  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      pendingOffset.current = {
        x: event.nativeEvent.contentOffset.x,
        y: event.nativeEvent.contentOffset.y,
      };
      if (sampleTimer.current === null) {
        sampleTimer.current = setTimeout(flushSample, THUMB_SAMPLE_MS);
      }

      if (visibility === 'hidden') return;
      if (hideTimer.current) clearTimeout(hideTimer.current);
      fadeTo(1);
      if (visibility !== 'always') {
        hideTimer.current = setTimeout(() => fadeTo(0), THUMB_AUTO_HIDE_MS);
      }
      onScrollProp?.(event);
    },
    [fadeTo, flushSample, onScrollProp, visibility],
  );

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { height, width } = event.nativeEvent.layout;
    setState((prev) => {
      const next: ScrollThumbState = {
        containerHeight: height,
        containerWidth: width,
        contentHeight: prev.contentHeight,
        contentWidth: prev.contentWidth,
        hasVerticalOverflow:
          !isHorizontal && prev.contentHeight > height + OVERFLOW_SLOP && height > 0,
        hasHorizontalOverflow:
          (isHorizontal || isBoth) && prev.contentWidth > width + OVERFLOW_SLOP && width > 0,
      };
      return sameState(prev, next) ? prev : next;
    });
    onLayoutProp?.(event);
  }, [isBoth, isHorizontal, onLayoutProp]);

  const onContentSizeChange = useCallback(
    (width: number, height: number) => {
      setState((prev) => {
        const next: ScrollThumbState = {
          containerHeight: prev.containerHeight,
          containerWidth: prev.containerWidth,
          contentHeight: height,
          contentWidth: width,
          hasVerticalOverflow:
            !isHorizontal && height > prev.containerHeight + OVERFLOW_SLOP && prev.containerHeight > 0,
          hasHorizontalOverflow:
            (isHorizontal || isBoth) && width > prev.containerWidth + OVERFLOW_SLOP && prev.containerWidth > 0,
        };
        return sameState(prev, next) ? prev : next;
      });
      onContentSizeChangeProp?.(width, height);
    },
    [isBoth, isHorizontal, onContentSizeChangeProp],
  );

  useEffect(() => {
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (sampleTimer.current) clearTimeout(sampleTimer.current);
      opacity.stopAnimation();
    };
  }, [opacity]);

  const verticalTrackHeight = Math.max(0, state.containerHeight - THUMB_INSET * 2);
  const verticalThumbHeight = state.hasVerticalOverflow
    ? Math.max(
        MIN_THUMB_EXTENT,
        Math.min(
          verticalTrackHeight,
          Math.round((state.containerHeight / state.contentHeight) * verticalTrackHeight),
        ),
      )
    : 0;
  const verticalMaxTop = Math.max(0, verticalTrackHeight - verticalThumbHeight);
  const verticalScrollable = Math.max(1, state.contentHeight - state.containerHeight);
  const verticalTranslateY = scrollY.interpolate({
    inputRange: [0, verticalScrollable],
    outputRange: [0, verticalMaxTop],
    extrapolate: 'clamp',
  });

  const horizontalTrackWidth = Math.max(0, state.containerWidth - THUMB_INSET * 2);
  const horizontalThumbWidth = state.hasHorizontalOverflow
    ? Math.max(
        MIN_THUMB_EXTENT,
        Math.min(
          horizontalTrackWidth,
          Math.round((state.containerWidth / state.contentWidth) * horizontalTrackWidth),
        ),
      )
    : 0;
  const horizontalMaxLeft = Math.max(0, horizontalTrackWidth - horizontalThumbWidth);
  const horizontalScrollable = Math.max(1, state.contentWidth - state.containerWidth);
  const horizontalTranslateX = scrollX.interpolate({
    inputRange: [0, horizontalScrollable],
    outputRange: [0, horizontalMaxLeft],
    extrapolate: 'clamp',
  });

  return {
    opacity,
    onScroll,
    onLayout,
    onContentSizeChange,
    hasVerticalOverflow: state.hasVerticalOverflow,
    hasHorizontalOverflow: state.hasHorizontalOverflow,
    verticalThumbHeight,
    verticalTranslateY,
    horizontalThumbWidth,
    horizontalTranslateX,
  };
}

export type ScrollThumb = ReturnType<typeof useScrollThumb>;
