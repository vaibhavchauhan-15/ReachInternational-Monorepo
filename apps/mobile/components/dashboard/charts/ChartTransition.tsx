import React, { useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

export interface ChartTransitionProps {
  transitionKey: string;
  children: React.ReactNode;
}

export const ChartTransition: React.FC<ChartTransitionProps> = ({
  transitionKey,
  children,
}) => {
  const opacity = useSharedValue(1);
  const translateY = useSharedValue(0);

  useEffect(() => {
    opacity.value = 0.25;
    translateY.value = 6;
    opacity.value = withTiming(1, {
      duration: 240,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
    translateY.value = withTiming(0, {
      duration: 260,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
  }, [transitionKey, opacity, translateY]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  return (
    <View style={styles.root}>
      <Animated.View style={animStyle}>{children}</Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    width: '100%',
  },
});
