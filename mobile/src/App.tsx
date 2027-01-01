import React, { Component, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFonts } from 'expo-font';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { AuthProvider } from './contexts/AuthContext';
import { ConfirmDialogProvider } from './contexts/ConfirmDialogContext';
import { LoadingProvider } from './contexts/LoadingContext';
import { NotificationProvider } from './contexts/NotificationContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { AnimatedSplashOverlay } from './components/AnimatedSplashOverlay';
import { DanmusaWelcomeLoader } from './components/FintechUI';
import { AppNavigator } from './navigation/AppNavigator';

interface ErrorBoundaryState {
  errorMessage: string | null;
}

class AppErrorBoundary extends Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { errorMessage: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { errorMessage: error?.message || 'Unexpected startup error.' };
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <View style={styles.errorContainer}>
          <Text style={styles.errorTitle}>Unable to start SWIFTPAY DATA SUB</Text>
          <Text style={styles.errorBody}>{this.state.errorMessage}</Text>
          <Pressable
            style={styles.retryButton}
            onPress={() => this.setState({ errorMessage: null })}
          >
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        </View>
      );
    }

    return this.props.children;
  }
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts(Ionicons.font);
  const [showSplash, setShowSplash] = useState(true);

  if (!fontsLoaded && !fontError) {
    return <DanmusaWelcomeLoader message="Starting SWIFTPAY DATA SUB..." />;
  }

  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <AppErrorBoundary>
        <ThemeProvider>
          <NotificationProvider>
            <ConfirmDialogProvider>
              <LoadingProvider>
                <AuthProvider>
                  <AppNavigator />
                  {showSplash ? (
                    <AnimatedSplashOverlay onFinish={() => setShowSplash(false)} />
                  ) : null}
                </AuthProvider>
              </LoadingProvider>
            </ConfirmDialogProvider>
          </NotificationProvider>
        </ThemeProvider>
      </AppErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  errorContainer: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#101D35',
    textAlign: 'center',
    marginBottom: 8,
  },
  errorBody: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    marginBottom: 20,
  },
  retryButton: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 10,
  },
  retryText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
});
