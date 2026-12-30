// src/smart/bleMac.js
//
// Finding a Bluetooth device's MAC address, which browsers don't hand out but
// QiYi devices want in their hello. It can come from the device's
// advertisements (where the browser exposes them), from its name, or from the
// user; one that worked is remembered for that device.

const MAC_RE = /^([0-9A-F]{2}[:\-\s]){5}[0-9A-F]{2}$/i;

const cacheKey = (device) => `pts.ble.mac.${device?.id || device?.name || "unknown"}`;

export function parseMac(text) {
  const t = String(text || "").trim();
  return MAC_RE.test(t) ? t.replace(/[-\s]/g, ":").toUpperCase() : null;
}

export function readCachedMac(device) {
  try {
    return parseMac(window.localStorage?.getItem(cacheKey(device)));
  } catch (_) {
    return null;
  }
}

export function writeCachedMac(device, mac) {
  try {
    if (mac) window.localStorage?.setItem(cacheKey(device), mac);
    else window.localStorage?.removeItem(cacheKey(device));
  } catch (_) {}
}

/** Manufacturer data (Map or, in Bluefy, the raw field) -> MAC: 6 bytes, last first. */
export function macFromManufacturerData(data, companyId) {
  let view = null;
  if (data instanceof DataView) {
    if (data.byteLength >= 8) view = new DataView(data.buffer, data.byteOffset + 2, data.byteLength - 2);
  } else {
    view = data?.get?.(companyId) || null;
  }
  if (!view || view.byteLength < 6) return null;
  const parts = [];
  for (let i = 5; i >= 0; i--) parts.push(view.getUint8(i).toString(16).padStart(2, "0"));
  return parts.join(":").toUpperCase();
}

/**
 * Listen for the MAC in the device's advertisements. Must run before
 * gatt.connect(): a connected device stops advertising. null when the browser
 * can't listen (Chrome on a Mac needs a flag) or nothing came in time.
 */
export function macFromAdvertisements(device, companyId, timeoutMs = 4000) {
  if (typeof device?.watchAdvertisements !== "function") return Promise.resolve(null);
  return new Promise((resolve) => {
    const controller = new AbortController();
    let timer = null;
    const finish = (mac) => {
      clearTimeout(timer);
      device.removeEventListener("advertisementreceived", onAdvertisement);
      controller.abort();
      resolve(mac);
    };
    const onAdvertisement = (event) => {
      const mac = macFromManufacturerData(event.manufacturerData, companyId);
      if (mac) finish(mac);
    };
    timer = setTimeout(() => finish(null), timeoutMs);
    device.addEventListener("advertisementreceived", onAdvertisement);
    Promise.resolve()
      .then(() => device.watchAdvertisements({ signal: controller.signal }))
      .catch(() => finish(null));
  });
}

export function promptForMac(device, what, suggestion = "") {
  try {
    return parseMac(
      window.prompt(
        `Couldn't work out the Bluetooth address of ${device?.name?.trim() || `your ${what}`}.\n` +
          `Enter it to connect (AA:BB:CC:DD:EE:FF). The QiYi app shows it, and so does ` +
          `chrome://bluetooth-internals under Devices on Windows and Linux.`,
        suggestion
      )
    );
  } catch (_) {
    return null;
  }
}

/**
 * Try addresses until `tryMac(mac)` says the device answered: the remembered
 * one, the advertised one, those its name implies, then one typed by the user.
 * Resolves to the address that worked, or throws.
 */
export async function findWorkingMac({ device, advertised, candidates, what, tryMac }) {
  const known = [readCachedMac(device), advertised, ...candidates].filter(Boolean);
  for (const mac of new Set(known)) {
    if (await tryMac(mac)) {
      writeCachedMac(device, mac);
      return mac;
    }
  }
  writeCachedMac(device, null);
  const typed = promptForMac(device, what, known[0] || "");
  if (typed && (await tryMac(typed))) {
    writeCachedMac(device, typed);
    return typed;
  }
  throw new Error(
    typed
      ? `The ${what} didn't answer. Check the address, turn it off and on, then try again.`
      : `Couldn't connect to the ${what} without its Bluetooth address. Turn it off and on, then try again.`
  );
}
