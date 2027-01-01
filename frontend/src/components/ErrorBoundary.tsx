import { Component, type ReactNode } from "react";
import { ErrorState } from "./ui/feedback";

/** Keeps one broken page from taking down the whole application. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return <ErrorState error={new Error("This page could not be displayed.")} retry={() => window.location.reload()} />;
    return this.props.children;
  }
}
