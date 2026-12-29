import React from 'react';
import { ShieldAlert, RotateCcw } from 'lucide-react';
import { NeuButton } from './NeuButton';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected application error.' };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[Citadel ErrorBoundary]', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-background text-text flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-red-500/40 bg-surface p-6 text-center space-y-4 shadow-xl">
            <ShieldAlert className="w-12 h-12 text-red-500 mx-auto" />
            <h1 className="text-xl font-display font-bold">Citadel Recovery Mode</h1>
            <p className="text-sm text-text-muted">{this.state.message}</p>
            <NeuButton
              variant="primary"
              className="w-full"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
            >
              <RotateCcw className="w-4 h-4" /> Reload Application
            </NeuButton>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
