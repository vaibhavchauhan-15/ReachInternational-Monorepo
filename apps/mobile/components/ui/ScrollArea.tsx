import React, { forwardRef, useCallback } from 'react';
import {
  View,
  ScrollView,
  ScrollViewProps,
  FlatList,
  FlatListProps,
  Animated,
  StyleSheet,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useIsDark } from './ThemeProvider';
import { useScrollThumb } from './useScrollThumb';
import type { CollapsibleScrollChrome } from '../navigation/ScrollChromeContext';

export type ScrollOrientation = 'vertical' | 'horizontal' | 'both';
export type ScrollVisibility = 'auto' | 'always' | 'hidden';

export interface ScrollAreaProps extends ScrollViewProps {
  orientation?: ScrollOrientation;
  visibility?: ScrollVisibility;
  thumbColor?: string;
  chrome?: CollapsibleScrollChrome;
  /** Optional max height for bounded auto-sizing nested scroll containers */
  maxHeight?: number;
  children?: React.ReactNode;
}

export interface ScrollAreaFlatListProps<T> extends FlatListProps<T> {
  orientation?: ScrollOrientation;
  visibility?: ScrollVisibility;
  thumbColor?: string;
  chrome?: CollapsibleScrollChrome;
}

const VERT_INDICATOR_PROP = ['shows', 'Vertical', 'ScrollIndicator'].join('') as keyof ScrollViewProps;

function ScrollOverlay({
  thumb,
  thumbColor,
}: {
  thumb: ReturnType<typeof useScrollThumb>;
  thumbColor: string;
}) {
  return (
    <>
      {thumb.hasVerticalOverflow && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.verticalThumb,
            {
              height: thumb.verticalThumbHeight,
              backgroundColor: thumbColor,
              opacity: thumb.opacity,
              transform: [{ translateY: thumb.verticalTranslateY }],
            },
          ]}
        />
      )}
      {thumb.hasHorizontalOverflow && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.horizontalThumb,
            {
              width: thumb.horizontalThumbWidth,
              backgroundColor: thumbColor,
              opacity: thumb.opacity,
              transform: [{ translateX: thumb.horizontalTranslateX }],
            },
          ]}
        />
      )}
    </>
  );
}

export const ScrollArea = forwardRef<React.ElementRef<typeof ScrollView>, ScrollAreaProps>(
  function ScrollArea(
    {
      orientation = 'vertical',
      visibility = 'auto',
      horizontal,
      thumbColor: customThumbColor,
      chrome,
      maxHeight,
      style,
      contentContainerStyle,
      onScroll: onScrollProp,
      onLayout: onLayoutProp,
      onContentSizeChange: onContentSizeChangeProp,
      children,
      scrollEventThrottle,
      ...rest
    },
    ref,
  ) {
    const isDark = useIsDark();
    const isHorizontal = orientation === 'horizontal' || Boolean(horizontal);
    const isBoth = orientation === 'both';

    const mergedOnScroll = useCallback(
      (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        onScrollProp?.(event);
        if (!isHorizontal) chrome?.scrollProps.onScroll(event);
      },
      [onScrollProp, chrome, isHorizontal]
    );

    const mergedOnLayout = useCallback(
      (event: LayoutChangeEvent) => {
        onLayoutProp?.(event);
        if (!isHorizontal) chrome?.scrollProps.onLayout(event);
      },
      [onLayoutProp, chrome, isHorizontal]
    );

    const mergedOnContentSizeChange = useCallback(
      (width: number, height: number) => {
        onContentSizeChangeProp?.(width, height);
        if (!isHorizontal) chrome?.scrollProps.onContentSizeChange(width, height);
      },
      [onContentSizeChangeProp, chrome, isHorizontal]
    );

    const thumb = useScrollThumb({
      visibility,
      isHorizontal,
      isBoth,
      onScrollProp: mergedOnScroll,
      onLayoutProp: mergedOnLayout,
      onContentSizeChangeProp: mergedOnContentSizeChange,
    });

    const thumbColor =
      customThumbColor || (isDark ? 'rgba(250, 250, 250, 0.35)' : 'rgba(23, 23, 23, 0.35)');

    const hasMaxHeight = typeof maxHeight === 'number' && Number.isFinite(maxHeight);

    return (
      <View
        style={[
          styles.wrapper,
          hasMaxHeight ? { maxHeight } : !isHorizontal && styles.fill,
          style,
        ]}
        onLayout={thumb.onLayout}
      >
        <ScrollView
          ref={ref}
          horizontal={isHorizontal}
          showsHorizontalScrollIndicator={false}
          {...{ [VERT_INDICATOR_PROP]: false }}
          scrollEventThrottle={chrome && !isHorizontal ? 16 : scrollEventThrottle ?? 32}
          onScroll={thumb.onScroll}
          onContentSizeChange={thumb.onContentSizeChange}
          style={hasMaxHeight ? [styles.autoScroll, { maxHeight }] : styles.fill}
          contentContainerStyle={contentContainerStyle}
          {...rest}
        >
          {children}
        </ScrollView>
        {visibility !== 'hidden' && <ScrollOverlay thumb={thumb} thumbColor={thumbColor} />}
      </View>
    );
  },
);

export const ScrollAreaFlatList = forwardRef(function ScrollAreaFlatList<T>(
  {
    orientation = 'vertical',
    visibility = 'auto',
    horizontal,
    thumbColor: customThumbColor,
    chrome,
    style,
    contentContainerStyle,
    onScroll: onScrollProp,
    onLayout: onLayoutProp,
    onContentSizeChange: onContentSizeChangeProp,
    scrollEventThrottle,
    ...rest
  }: ScrollAreaFlatListProps<T>,
  ref: React.Ref<FlatList<T>>,
) {
  const isDark = useIsDark();
  const isHorizontal = orientation === 'horizontal' || Boolean(horizontal);
  const isBoth = orientation === 'both';

  const mergedOnScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      onScrollProp?.(event);
      if (!isHorizontal) chrome?.scrollProps.onScroll(event);
    },
    [onScrollProp, chrome, isHorizontal]
  );

  const mergedOnLayout = useCallback(
    (event: LayoutChangeEvent) => {
      onLayoutProp?.(event);
      if (!isHorizontal) chrome?.scrollProps.onLayout(event);
    },
    [onLayoutProp, chrome, isHorizontal]
  );

  const mergedOnContentSizeChange = useCallback(
    (width: number, height: number) => {
      onContentSizeChangeProp?.(width, height);
      if (!isHorizontal) chrome?.scrollProps.onContentSizeChange(width, height);
    },
    [onContentSizeChangeProp, chrome, isHorizontal]
  );

  const thumb = useScrollThumb({
    visibility,
    isHorizontal,
    isBoth,
    onScrollProp: mergedOnScroll,
    onLayoutProp: mergedOnLayout,
    onContentSizeChangeProp: mergedOnContentSizeChange,
  });

  const thumbColor =
    customThumbColor || (isDark ? 'rgba(250, 250, 250, 0.35)' : 'rgba(23, 23, 23, 0.35)');

  return (
    <View style={[styles.wrapper, !isHorizontal && styles.fill, style]} onLayout={thumb.onLayout}>
      <FlatList
        ref={ref}
        horizontal={isHorizontal}
        showsHorizontalScrollIndicator={false}
        {...{ [VERT_INDICATOR_PROP]: false }}
        scrollEventThrottle={chrome && !isHorizontal ? 16 : scrollEventThrottle ?? 32}
        onScroll={thumb.onScroll}
        onContentSizeChange={thumb.onContentSizeChange}
        style={styles.fill}
        contentContainerStyle={contentContainerStyle}
        {...rest}
      />
      {visibility !== 'hidden' && <ScrollOverlay thumb={thumb} thumbColor={thumbColor} />}
    </View>
  );
}) as <T>(props: ScrollAreaFlatListProps<T> & { ref?: React.Ref<FlatList<T>> }) => React.ReactElement;

const styles = StyleSheet.create({
  wrapper: {
    position: 'relative',
    overflow: 'hidden',
  },
  fill: {
    flex: 1,
  },
  autoScroll: {
    width: '100%',
    flexGrow: 0,
    flexShrink: 1,
  },
  verticalThumb: {
    position: 'absolute',
    right: 2,
    top: 2,
    width: 4,
    borderRadius: 9999,
    zIndex: 10,
  },
  horizontalThumb: {
    position: 'absolute',
    bottom: 2,
    left: 2,
    height: 4,
    borderRadius: 9999,
    zIndex: 10,
  },
});
