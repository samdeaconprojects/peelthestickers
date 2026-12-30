import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isPickerCancelled } from "../smart/bluetoothSupport";
import { GanTimerState, ganTimeToMs } from "../smart/ganTimerClient";
import { getTimerDevice } from "../smart/timerDevices";
import { useSettings } from "./SettingsContext";

// Named for the first timer it supported; it now runs whichever physical timer
// is the Timer Input (GAN, QiYi, Stackmat: see smart/timerDevices.js). They all
// report the GAN library's states.
const GanTimerContext = createContext(null);

const NO_SIGNAL_NOTICE =
  "No signal from the timer. Check that it is on and its cable is plugged in, then the audio input in Settings › Timer.";

export const useGanTimer = () => useContext(GanTimerContext);

function parseDisplayTimeToMs(displayTime) {
  if (displayTime == null) return null;
  if (typeof displayTime === "object") return ganTimeToMs(displayTime);

  const n = Number(displayTime);
  if (Number.isFinite(n)) {
    if (n > 1000) return Math.round(n);
    return Math.round(n * 1000);
  }

  const s = String(displayTime).trim();
  if (!s) return null;

  if (s.includes(":")) {
    const [mStr, secStrRaw] = s.split(":");
    const m = Number(mStr);
    const sec = Number(secStrRaw);
    if (!Number.isFinite(m) || !Number.isFinite(sec)) return null;
    return Math.round(m * 60000 + sec * 1000);
  }

  const sec = Number(s);
  if (!Number.isFinite(sec)) return null;
  return Math.round(sec * 1000);
}

function normalizeGanRecordedTimeToMs(ev) {
  return ganTimeToMs(ev?.recordedTime ?? ev?.time ?? ev?.ms);
}

function normalizePenaltyValue(penalty) {
  const value = String(penalty || "").trim().toUpperCase();
  if (value === "+2") return "+2";
  if (value === "DNF") return "DNF";
  return null;
}

function getSolveDisplayState(solve) {
  const penalty = normalizePenaltyValue(solve?.penalty ?? solve?.Penalty);
  if (penalty === "DNF") {
    return { penalty: "DNF", timeMs: 0 };
  }

  const finalTimeMs = Number(solve?.finalTimeMs);
  if (Number.isFinite(finalTimeMs) && finalTimeMs >= 0) {
    return { penalty, timeMs: finalTimeMs };
  }

  const rawTimeMs = Number(solve?.rawTimeMs);
  if (Number.isFinite(rawTimeMs) && rawTimeMs >= 0) {
    return { penalty, timeMs: penalty === "+2" ? rawTimeMs + 2000 : rawTimeMs };
  }

  const time = Number(solve?.time);
  if (Number.isFinite(time) && time >= 0 && time !== Number.MAX_SAFE_INTEGER) {
    return { penalty, timeMs: time };
  }

  return { penalty: null, timeMs: 0 };
}

function getSolveDisplaySignature(solve) {
  const { penalty, timeMs } = getSolveDisplayState(solve);
  return `${penalty || ""}|${Number.isFinite(timeMs) ? timeMs : "NaN"}`;
}

export function GanTimerProvider({ children }) {
  const { settings } = useSettings();
  const timerInput = settings?.timerInput;

  const [ganConnected, setGanConnected] = useState(false);
  const [ganConnecting, setGanConnecting] = useState(false);
  const [ganStatus, setGanStatus] = useState("");
  const [ganAwaitingFinal, setGanAwaitingFinal] = useState(false);
  const [ganReady, setGanReady] = useState(false);
  const [ganDot, setGanDot] = useState("disconnected");
  // What the user should know about the connection, "" when all is well.
  const [ganNotice, setGanNotice] = useState("");
  const [timerOn, setTimerOn] = useState(false);
  const [elapsedTime, setElapsedTime] = useState(0);
  const [lastTime, setLastTime] = useState(0);
  const [lastPenalty, setLastPenalty] = useState(null);

  const ganClientRef = useRef(null);
  // The Timer Input the client was made for.
  const connectedInputRef = useRef(null);
  const ganSaveLockRef = useRef(false);
  const ganReadFallbackLockRef = useRef(false);
  const addTimeHandlerRef = useRef(null);
  const intervalRef = useRef(null);
  const startRef = useRef(null);
  const lastSyncedSolveSignatureRef = useRef(null);

  const stopLocalStopwatch = useCallback(() => {
    if (intervalRef.current) clearInterval(intervalRef.current);
    intervalRef.current = null;
    setTimerOn(false);
  }, []);

  // elapsedMs: how far in the timer already is (picked up mid-solve).
  const startLocalStopwatch = useCallback((elapsedMs = 0) => {
    startRef.current = Date.now() - elapsedMs;
    setElapsedTime(elapsedMs);
    setTimerOn(true);

    if (intervalRef.current) clearInterval(intervalRef.current);
    intervalRef.current = setInterval(() => {
      setElapsedTime(Date.now() - startRef.current);
    }, 10);
  }, []);

  const finalizeGanSolve = useCallback((ms) => {
    if (!Number.isFinite(ms) || ms < 0) return;

    setGanAwaitingFinal(false);
    stopLocalStopwatch();

    setElapsedTime(ms);
    setLastTime(ms);
    setLastPenalty(null);

    if (!ganSaveLockRef.current) {
      ganSaveLockRef.current = true;
      addTimeHandlerRef.current?.(ms);
    }
  }, [stopLocalStopwatch]);

  const tryFallbackReadFromTimer = useCallback(async () => {
    if (ganReadFallbackLockRef.current) return;
    ganReadFallbackLockRef.current = true;

    // The GATT read can fail transiently (e.g. another operation in progress),
    // so retry a few times instead of dropping the solve.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (ganSaveLockRef.current) return;

      try {
        const rec = await ganClientRef.current?.getRecordedTimes?.();
        const ms =
          parseDisplayTimeToMs(rec?.displayTime) ??
          parseDisplayTimeToMs(rec?.previousTimes?.[0]);

        if (ms != null) {
          finalizeGanSolve(ms);
          return;
        }
      } catch (e) {
        console.error("GAN getRecordedTimes fallback failed:", e);
      }

      await new Promise((resolve) => setTimeout(resolve, 200));
    }

    ganReadFallbackLockRef.current = false;
    setGanAwaitingFinal(false);
  }, [finalizeGanSolve]);

  const disconnectGan = useCallback(async () => {
    try {
      await ganClientRef.current?.disconnect?.();
    } catch (_) {}

    setGanConnected(false);
    setGanConnecting(false);
    setGanStatus("");
    setGanAwaitingFinal(false);
    setGanReady(false);
    setGanDot("disconnected");
    setGanNotice("");

    ganSaveLockRef.current = false;
    ganReadFallbackLockRef.current = false;
    stopLocalStopwatch();
  }, [stopLocalStopwatch]);

  const connectGan = useCallback(async () => {
    if (ganConnecting) return;
    const device = getTimerDevice(timerInput);
    if (!device) return;

    const unavailable = device.unavailableReason();
    setGanNotice(unavailable);
    if (unavailable) return;

    setGanStatus("");
    setGanConnecting(true);
    setGanDot("connecting");

    try {
      if (!ganClientRef.current || connectedInputRef.current !== timerInput) {
        ganClientRef.current = device.createClient();
        connectedInputRef.current = timerInput;
      }

      await ganClientRef.current.connect({
        onState: async (ev) => {
          if (ev?.state === GanTimerState.IDLE) setGanStatus("Idle");
          if (ev?.state === GanTimerState.RUNNING) setGanStatus("Solving…");
          if (ev?.state === GanTimerState.STOPPED) setGanStatus("Stopped");
          if (ev?.state === GanTimerState.FINISHED) setGanStatus("Finished");

          if (ev?.state === GanTimerState.GET_SET) setGanReady(true);
          if (
            ev?.state === GanTimerState.HANDS_ON ||
            ev?.state === GanTimerState.HANDS_OFF ||
            ev?.state === GanTimerState.IDLE
          ) {
            setGanReady(false);
          }

          if (ev?.state === GanTimerState.RUNNING) {
            ganSaveLockRef.current = false;
            ganReadFallbackLockRef.current = false;

            setGanReady(false);
            setGanAwaitingFinal(false);
            startLocalStopwatch(Number(ev.elapsedMs) || 0);
          }

          // Reset during a solve: drop it.
          if (ev?.state === GanTimerState.IDLE) stopLocalStopwatch();

          // Stopped, with the final time still to come: show this one meanwhile.
          if (ev?.pendingMs != null) {
            stopLocalStopwatch();
            setLastTime(ev.pendingMs);
            setLastPenalty(null);
            return;
          }

          if (ev?.state === GanTimerState.STOPPED || ev?.state === GanTimerState.FINISHED) {
            stopLocalStopwatch();

            const ms = normalizeGanRecordedTimeToMs(ev);

            if (ms != null) {
              finalizeGanSolve(ms);
            } else if (!ganSaveLockRef.current) {
              // FINISHED follows STOPPED with no time; only read back if the
              // STOPPED time never arrived.
              setGanAwaitingFinal(true);
              await tryFallbackReadFromTimer();
            }
          }
        },

        onSolve: ({ ms }) => {
          finalizeGanSolve(ms);
        },

        // Stackmat only: listening is not the same as hearing the timer.
        onSignal: (hasSignal) => {
          setGanDot(hasSignal ? "connected" : "connecting");
          setGanNotice(hasSignal ? "" : NO_SIGNAL_NOTICE);
          if (!hasSignal) {
            setGanReady(false);
            stopLocalStopwatch();
          }
        },

        onDisconnect: () => {
          setGanStatus("Disconnected");
          setGanConnected(false);
          setGanConnecting(false);
          setGanAwaitingFinal(false);
          setGanReady(false);
          setGanDot("disconnected");

          ganSaveLockRef.current = false;
          ganReadFallbackLockRef.current = false;
          stopLocalStopwatch();
        },

        onError: (err) => {
          console.error("GAN timer error:", err);
          setGanStatus("Error");
          setGanConnected(false);
          setGanConnecting(false);
          setGanAwaitingFinal(false);
          setGanReady(false);
          setGanDot("error");

          ganSaveLockRef.current = false;
          ganReadFallbackLockRef.current = false;
          stopLocalStopwatch();
        },
      });

      setGanConnected(true);
      setGanStatus("Connected");
      // A Stackmat client is only listening until it hears the timer.
      setGanDot(ganClientRef.current.hasSignal === false ? "connecting" : "connected");
    } catch (e) {
      console.error("Timer connect failed:", e);
      setGanStatus("Connect failed");
      setGanConnected(false);
      const cancelled = isPickerCancelled(e);
      setGanDot(cancelled ? "disconnected" : "error");
      setGanNotice(cancelled ? "" : e?.message || "Couldn't connect to the timer.");
    } finally {
      setGanConnecting(false);
    }
  }, [finalizeGanSolve, ganConnecting, startLocalStopwatch, stopLocalStopwatch, timerInput, tryFallbackReadFromTimer]);

  const registerAddTimeHandler = useCallback((handler) => {
    addTimeHandlerRef.current = typeof handler === "function" ? handler : null;
  }, []);

  const syncLatestSolve = useCallback((latestSolve) => {
    if (timerOn) return;

    const signature = getSolveDisplaySignature(latestSolve);
    if (signature === lastSyncedSolveSignatureRef.current) return;

    const { timeMs, penalty } = getSolveDisplayState(latestSolve);
    lastSyncedSolveSignatureRef.current = signature;
    setLastTime(timeMs);
    setLastPenalty(penalty);
  }, [timerOn]);

  useEffect(() => {
    if (ganConnected && connectedInputRef.current !== timerInput) disconnectGan();
  }, [disconnectGan, ganConnected, timerInput]);

  // A notice about one timer means nothing for the next.
  useEffect(() => {
    setGanNotice("");
  }, [timerInput]);

  useEffect(() => {
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      try {
        ganClientRef.current?.disconnect?.();
      } catch (_) {}
    };
  }, []);

  const value = useMemo(
    () => ({
      ganConnected,
      ganConnecting,
      ganStatus,
      ganAwaitingFinal,
      ganReady,
      ganDot,
      ganNotice,
      timerOn,
      elapsedTime,
      lastTime,
      lastPenalty,
      connectGan,
      disconnectGan,
      registerAddTimeHandler,
      syncLatestSolve,
    }),
    [
      connectGan,
      disconnectGan,
      elapsedTime,
      ganAwaitingFinal,
      ganConnected,
      ganConnecting,
      ganDot,
      ganNotice,
      ganReady,
      ganStatus,
      lastPenalty,
      lastTime,
      registerAddTimeHandler,
      syncLatestSolve,
      timerOn,
    ]
  );

  return (
    <GanTimerContext.Provider value={value}>
      {children}
    </GanTimerContext.Provider>
  );
}
