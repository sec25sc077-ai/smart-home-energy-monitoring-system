import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

interface Props {
  children: ReactNode;
}
interface State {
  hasError: boolean;
  message: string;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || "Unexpected error" };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("UI error boundary caught an error", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-crit/30 bg-crit/10 text-crit">
            <AlertTriangle size={26} />
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-paper">This section could not be displayed</h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted">An unexpected error occurred while rendering this page. Your data is safe.</p>
          </div>
          <button type="button" className="btn-primary" onClick={() => window.location.reload()}>
            <RefreshCw size={16} /> Reload page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
