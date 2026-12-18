import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = {
  /** A caught error is cleared when this changes, for example to another page's id. */
  resetKey?: string;
  fallback: (error: unknown, reset: () => void) => ReactNode;
  children: ReactNode;
};

type State = { failure: { error: unknown } | null; resetKey?: string };

/** Keeps a render error inside its subtree instead of taking down the whole route. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failure: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { failure: { error } };
  }

  // Cleared during render, so the fallback never shows under the next page.
  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.resetKey ? null : { failure: null, resetKey: props.resetKey };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("Caught a render error", error, info.componentStack);
  }

  reset = () => this.setState({ failure: null });

  render() {
    const { failure } = this.state;
    return failure ? this.props.fallback(failure.error, this.reset) : this.props.children;
  }
}
