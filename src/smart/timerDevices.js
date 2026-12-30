// src/smart/timerDevices.js
//
// Physical timers a solve can come from. The key is the Timer Input setting,
// which is also the TimerInput tag its solves get. Every client has the
// surface of GanTimerClient; GanTimerContext runs whichever is selected.

import { bluetoothUnavailableReason } from "./bluetoothSupport";
import { GanTimerClient } from "./ganTimerClient";
import { QiyiTimerClient } from "./qiyiTimerClient";
import { StackmatClient, stackmatUnavailableReason } from "./stackmatClient";

export const GAN_TIMER_INPUT = "GAN Bluetooth";
export const QIYI_TIMER_INPUT = "QiYi Timer";
// Not "Stackmat": that used to be a second name for typing times in, and old
// settings and solves still carry it.
export const STACKMAT_INPUT = "Stackmat Timer";

const TIMER_DEVICES = {
  [GAN_TIMER_INPUT]: {
    label: "GAN Timer",
    unavailableReason: bluetoothUnavailableReason,
    createClient: () => new GanTimerClient(),
  },
  [QIYI_TIMER_INPUT]: {
    label: "QiYi Timer",
    unavailableReason: bluetoothUnavailableReason,
    createClient: () => new QiyiTimerClient(),
  },
  [STACKMAT_INPUT]: {
    label: "Stackmat",
    unavailableReason: stackmatUnavailableReason,
    createClient: () => new StackmatClient(),
  },
};

/** The physical timer for a Timer Input setting, or null (keyboard, cube…). */
export function getTimerDevice(timerInput) {
  return Object.prototype.hasOwnProperty.call(TIMER_DEVICES, timerInput) ? TIMER_DEVICES[timerInput] : null;
}
