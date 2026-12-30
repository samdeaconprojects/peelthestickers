// Web Bluetooth exists in Chrome/Edge on computers and Android, over https.
// Every iPhone/iPad browser runs on WebKit, which leaves it out; Bluefy is an
// iOS browser app that adds it.

function isAppleMobile(nav) {
  if (/iPhone|iPad|iPod/i.test(nav?.userAgent || "")) return true;
  // iPadOS asks for desktop sites, so it calls itself a Mac.
  return nav?.platform === "MacIntel" && Number(nav?.maxTouchPoints) > 1;
}

/** The user closed the browser's device list: a choice, not a failure. */
export function isPickerCancelled(err) {
  return err?.name === "NotFoundError" && /cancel/i.test(err?.message || "");
}

/** Why this browser can't connect over Bluetooth, or "" when it can. */
export function bluetoothUnavailableReason(nav = typeof navigator === "undefined" ? null : navigator) {
  if (nav?.bluetooth?.requestDevice) return "";
  if (isAppleMobile(nav)) {
    return "iPhone and iPad browsers like Safari and Chrome can't use Bluetooth. Open this site in the Bluefy app to connect.";
  }
  return "This browser can't use Bluetooth. Open this site in Chrome or Edge to connect.";
}
