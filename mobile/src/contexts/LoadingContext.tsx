import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { DanmusaWelcomeLoader } from '../components/FintechUI';

interface LoadingContextValue {
  isLoading: boolean;
  message: string;
  showLoading: (message?: string) => void;
  hideLoading: () => void;
  withLoading: <T>(message: string, task: () => Promise<T>) => Promise<T>;
}

const DEFAULT_MESSAGE = 'Loading...';

const LoadingContext = createContext<LoadingContextValue | null>(null);

export const LoadingProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const activeCountRef = useRef(0);
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState(DEFAULT_MESSAGE);

  const showLoading = useCallback((nextMessage?: string) => {
    activeCountRef.current += 1;
    setMessage(nextMessage && nextMessage.trim() ? nextMessage.trim() : DEFAULT_MESSAGE);
    setIsLoading(true);
  }, []);

  const hideLoading = useCallback(() => {
    activeCountRef.current = Math.max(0, activeCountRef.current - 1);
    if (activeCountRef.current === 0) {
      setIsLoading(false);
    }
  }, []);

  const withLoading = useCallback(
    async <T,>(nextMessage: string, task: () => Promise<T>): Promise<T> => {
      showLoading(nextMessage);
      try {
        return await task();
      } finally {
        hideLoading();
      }
    },
    [hideLoading, showLoading]
  );

  const value = useMemo<LoadingContextValue>(
    () => ({ isLoading, message, showLoading, hideLoading, withLoading }),
    [hideLoading, isLoading, message, showLoading, withLoading]
  );

  return (
    <LoadingContext.Provider value={value}>
      {children}
      {isLoading ? <DanmusaWelcomeLoader overlay message={message} /> : null}
    </LoadingContext.Provider>
  );
};

export function useGlobalLoading(): LoadingContextValue {
  const ctx = useContext(LoadingContext);
  if (!ctx) {
    throw new Error('useGlobalLoading must be used inside LoadingProvider');
  }
  return ctx;
}
