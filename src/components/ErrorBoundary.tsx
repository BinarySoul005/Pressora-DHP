import React from 'react';

interface ErrorBoundaryState {
  errorMessage: string | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { errorMessage: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { errorMessage: error?.message || 'Unexpected application error.' };
  }

  render() {
    if (this.state.errorMessage) {
      let friendly = this.state.errorMessage;
      try {
        const parsed = JSON.parse(this.state.errorMessage) as { error?: string; path?: string };
        if (parsed?.error) {
          friendly = `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
        }
      } catch {
        // plain string message
      }

      return (
        <div className="min-h-screen bg-[#F5F5F3] dark:bg-[#111110] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white dark:bg-[#1B1B19] border border-[#F2C2BA] dark:border-[#FF8A78]/40 rounded-2xl p-6 space-y-4">
            <p className="eyebrow text-[#9E1F11] dark:text-[#FF8A78]">Workshop Runtime Notice</p>
            <h1 className="text-xl font-bold text-[#141413] dark:text-[#F4F4F0]">
              Something interrupted this operation
            </h1>
            <p className="text-xs font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0] break-words">
              {friendly}
            </p>
            <button
              type="button"
              onClick={() => this.setState({ errorMessage: null })}
              className="px-4 py-2 rounded-xl bg-[#C82D1B] hover:bg-[#A92314] text-white text-xs font-semibold cursor-pointer"
            >
              Recover & Continue
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
