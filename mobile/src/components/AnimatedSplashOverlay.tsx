import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Image, StatusBar, StyleSheet, View } from 'react-native';
import { THEME } from '../theme/tokens';

const LANDING_LOGO = require('../../assets/brand/danmusa-logo-landing.png');

export function AnimatedSplashOverlay({ onFinish }: { onFinish: () => void }) {
  const containerOpacity = useRef(new Animated.Value(1)).current;
  const logoScale = useRef(new Animated.Value(0.92)).current;
  const pulseScale = useRef(new Animated.Value(0.9)).current;
  const pulseOpacity = useRef(new Animated.Value(0.5)).current;

  useEffect(() => {
    let completed = false;
    const finishOnce = () => {
      if (completed) return;
      completed = true;
      onFinish();
    };

    const safetyTimer = setTimeout(finishOnce, 1600);

    const pulseAnim = Animated.loop(
      Animated.parallel([
        Animated.timing(pulseScale, {
          toValue: 1.45,
          duration: 1100,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(pulseOpacity, {
          toValue: 0,
          duration: 1100,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
      ])
    );

    const sequence = Animated.sequence([
      Animated.timing(logoScale, {
        toValue: 1,
        duration: 420,
        easing: Easing.out(Easing.back(1.1)),
        useNativeDriver: true,
      }),
      Animated.delay(550),
      Animated.timing(containerOpacity, {
        toValue: 0,
        duration: 300,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }),
    ]);

    pulseAnim.start();
    sequence.start(() => {
      finishOnce();
    });

    return () => {
      clearTimeout(safetyTimer);
      pulseAnim.stop();
      sequence.stop();
    };
  }, [containerOpacity, logoScale, onFinish, pulseOpacity, pulseScale]);

  return (
    <Animated.View
      style={[styles.overlay, { opacity: containerOpacity }]}
      pointerEvents="auto"
      accessibilityLabel="SWIFTPAY DATA SUB"
    >
      <StatusBar barStyle="dark-content" backgroundColor={THEME.colors.background} translucent={false} />
      <View style={styles.stage}>
        <Animated.View
          style={[
            styles.pulseRing,
            {
              opacity: pulseOpacity,
              transform: [{ scale: pulseScale }],
            },
          ]}
        />
        <Animated.View style={[styles.logoBadge, { transform: [{ scale: logoScale }] }]}>
          <Image source={LANDING_LOGO} style={styles.logoImg} resizeMode="cover" />
        </Animated.View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    backgroundColor: THEME.colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stage: {
    width: 72,
    height: 72,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseRing: {
    position: 'absolute',
    width: 68,
    height: 68,
    borderRadius: 18,
    backgroundColor: 'rgba(37, 99, 235, 0.25)',
  },
  logoBadge: {
    width: 60,
    height: 60,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: THEME.colors.electricBlue,
    shadowColor: THEME.colors.electricBlue,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 6,
  },
  logoImg: {
    width: '100%',
    height: '100%',
  },
});
