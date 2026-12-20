"use client";

import { Component, type ReactNode } from "react";

interface DesignedPageGuardProps {
  /** The plain form or result, drawn in place of a designed page that throws. */
  fallback: ReactNode;
  children: ReactNode;
}

/**
 * Draws the plain form or result once a designed page has thrown. A layout is
 * checked before it is drawn, so this is the last guard, not the first: an app
 * with a faulty design still runs its method.
 */
export class DesignedPageGuard extends Component<DesignedPageGuardProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
