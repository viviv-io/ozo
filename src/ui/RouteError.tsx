// Catches a render throw in one route island so the rest of starfield (header, other panes) stays up.
// Without this, a late-loading child (StationPops after Streams paints) can blank the whole shell.
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { PillButton } from 'maia-ui';

interface Props { label: string; children: ReactNode }
interface State { err: Error | null }

export class RouteErrorBoundary extends Component<Props, State> {
  state: State = { err: null };
  static getDerivedStateFromError(err: Error): State { return { err }; }
  componentDidCatch(err: Error, info: ErrorInfo) {
    console.error(`[${this.props.label}]`, err, info.componentStack);
  }
  render() {
    const { err } = this.state;
    if (!err) return this.props.children;
    return (
      <div className="st-route-err" role="alert">
        <p><b>{this.props.label} hit an error</b> and was stopped so the rest of the page could stay.</p>
        <p className="dim mono">{err.message || String(err)}</p>
        <PillButton onClick={() => this.setState({ err: null })}>Try again</PillButton>
      </div>
    );
  }
}
