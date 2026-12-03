import React, { useEffect, useState } from "react";
import "./OfflineBanner.css";

/**
 * Persistent, unobtrusive status strip. Two situations show it:
 *  - we're currently offline (app still works, solves save locally)
 *  - we're back online but still have solves queued from earlier that
 *    haven't been reviewed/synced yet (the action opens the review popup)
 *
 * Either can be closed. Closing only lasts for the current situation: the
 * offline notice comes back the next time the connection drops, and the
 * "ready to add" notice comes back when more solves are queued. While it's
 * hidden, the nav logo's red glow still says the app is offline.
 */
export default function OfflineBanner({ isOnline, pendingCount = 0, isSignedIn, onReview }) {
  const [dismissedOffline, setDismissedOffline] = useState(false);
  const [dismissedPendingCount, setDismissedPendingCount] = useState(null);

  // Back online: the next drop should show the offline notice again.
  useEffect(() => {
    if (isOnline) setDismissedOffline(false);
  }, [isOnline]);

  if (isOnline && pendingCount === 0) return null;
  if (!isSignedIn) return null;
  if (!isOnline && dismissedOffline) return null;
  if (
    isOnline &&
    dismissedPendingCount != null &&
    pendingCount <= dismissedPendingCount
  ) {
    return null;
  }

  const close = () => {
    if (!isOnline) setDismissedOffline(true);
    else setDismissedPendingCount(pendingCount);
  };

  return (
    <div className={`offline-banner${isOnline ? " offline-banner--pending" : " offline-banner--offline"}`}>
      <span className="offline-banner__dot" aria-hidden="true" />
      {!isOnline ? (
        <span className="offline-banner__text">
          You're offline — timing still works, solves are saving on this device.
          {pendingCount > 0 ? ` (${pendingCount} waiting to sync)` : ""}
        </span>
      ) : (
        <span className="offline-banner__text">
          {pendingCount} solve{pendingCount === 1 ? "" : "s"} from this device ready to add to your profile.
        </span>
      )}
      {isOnline && pendingCount > 0 && (
        <button type="button" className="offline-banner__action" onClick={onReview}>
          Review solves →
        </button>
      )}
      <button
        type="button"
        className="offline-banner__close"
        onClick={close}
        aria-label="Close notice"
        title="Close"
      >
        ×
      </button>
    </div>
  );
}
