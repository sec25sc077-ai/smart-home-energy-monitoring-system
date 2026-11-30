import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

interface State {
  error: Error | null;
}

export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("TrustNet view error", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="glass mx-auto max-w-lg p-6 text-center">
          <AlertTriangle className="mx-auto h-6 w-6 text-amber" />
          <h2 className="mt-3 font-display text-base text-paper">This view could not be rendered</h2>
          <p className="mt-1 text-xs text-mist">{this.state.error.message}</p>
          <button
            onClick={() => this.setState({ error: null })}
            className="mt-4 rounded-lg border border-neon/30 px-3 py-1.5 text-xs text-neon transition hover:bg-neon/10"
          >
            Retry view
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
