import { bluetoothUnavailableReason } from "./bluetoothSupport";

test("no message when Web Bluetooth is there, even on an iPhone (Bluefy)", () => {
  expect(bluetoothUnavailableReason({ userAgent: "iPhone", bluetooth: { requestDevice() {} } })).toBe("");
});

test("iPhones and iPads are pointed at Bluefy", () => {
  expect(bluetoothUnavailableReason({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)" })).toMatch(/Bluefy/);
  expect(
    bluetoothUnavailableReason({ userAgent: "Macintosh", platform: "MacIntel", maxTouchPoints: 5 })
  ).toMatch(/Bluefy/);
});

test("other browsers are pointed at Chrome or Edge", () => {
  expect(bluetoothUnavailableReason({ userAgent: "Android Firefox" })).toMatch(/Chrome or Edge/);
  expect(
    bluetoothUnavailableReason({ userAgent: "Macintosh", platform: "MacIntel", maxTouchPoints: 0 })
  ).toMatch(/Chrome or Edge/);
});
