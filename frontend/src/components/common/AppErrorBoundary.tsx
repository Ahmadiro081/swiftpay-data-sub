import React from 'react';

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage?: string;
}

const CHUNK_RELOAD_KEY = 'swiftpay_chunk_reload_path';

export function isChunkLoadError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  const name = error instanceof Error ? error.name : '';
  const combined = `${name} ${message}`.toLowerCase();
  return (
    combined.includes('failed to fetch dynamically imported module') ||
    combined.includes('importing a module script failed') ||
    combined.includes('error loading dynamically imported module') ||
    combined.includes('loading chunk') ||
    combined.includes('chunkloaderror')
  );
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const msg =
      error instanceof Error
        ? `${error.name}: ${error.message}`
        : typeof error === 'string'
          ? error
          : '';
    return { hasError: true, errorMessage: msg ? msg.slice(0, 160) : undefined };
  }

  componentDidCatch(error: unknown): void {
    if (isChunkLoadError(error) && typeof window !== 'undefined') {
      try {
        const currentPath = `${window.location.pathname}${window.location.search}`;
        if (window.sessionStorage.getItem(CHUNK_RELOAD_KEY) !== currentPath) {
          window.sessionStorage.setItem(CHUNK_RELOAD_KEY, currentPath);
          window.location.reload();
        }
      } catch {
        window.location.reload();
      }
    }
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F8FF] p-6 font-sans">
        <div className="max-w-md w-full rounded-[16px] border border-[#E5E7EB] bg-white p-6 text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0B3CFF]">
            SWIFTPAY DATA SUB
          </p>
          <h1 className="mt-2 text-lg font-bold text-[#071633]">
            Something went wrong
          </h1>
          <p className="mt-2 text-sm text-[#6B7280]">
            An unexpected display error occurred. Reload the page to continue safely.
          </p>
          {this.state.errorMessage ? (
            <p className="mt-2 rounded-[8px] bg-[#F6F8FF] border border-[#E5E7EB] px-3 py-1.5 text-[11px] text-[#6B7280] break-words">
              {this.state.errorMessage}
            </p>
          ) : null}
          <div className="mt-5 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false })}
              className="inline-flex items-center justify-center h-11 rounded-[12px] border border-[#D1D5DB] bg-white px-4 text-sm font-semibold text-[#111827] hover:bg-[#F6F8FF] cursor-pointer"
            >
              Try Again
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center h-11 rounded-[12px] bg-[#0B3CFF] px-4 text-sm font-semibold text-white hover:bg-[#0930CC] cursor-pointer"
            >
              Reload Page
            </button>
          </div>
        </div>
      </div>
    );
  }
}
