import React, { useCallback, useEffect, useState } from "react";
import {
  getStackmatInput,
  listStackmatInputs,
  setStackmatInput,
  stackmatUnavailableReason,
} from "../../smart/stackmatClient";

// Which audio input the Stackmat is plugged into. Kept in this browser and
// applied at once, unlike the settings around it: it describes this computer.
export default function StackmatInputSettings({ Choice }) {
  const [inputs, setInputs] = useState([]);
  const [selected, setSelected] = useState(getStackmatInput);
  const [error, setError] = useState(stackmatUnavailableReason);

  const load = useCallback(async (ask) => {
    try {
      const found = await listStackmatInputs({ ask });
      setInputs(found);
      setError(ask && !found.length ? "No audio inputs found. Plug the timer in and try again." : "");
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    if (stackmatUnavailableReason()) return undefined;
    load(false);
    const refresh = () => load(false);
    navigator.mediaDevices.addEventListener?.("devicechange", refresh);
    return () => navigator.mediaDevices.removeEventListener?.("devicechange", refresh);
  }, [load]);

  const missing = selected && inputs.length > 0 && !inputs.some((d) => d.id === selected);

  return (
    <>
      <div className="settingsHintText">
        Connect the timer's data port to your computer's microphone or line-in jack
        with a 3.5 mm cable (a USB audio adapter works too), then press Connect
        Stackmat on the timer page. Computers with a combined headphone jack need a
        headset splitter.
      </div>
      <div className="setting-item">
        <label>Stackmat Audio Input</label>
        {inputs.length ? (
          <Choice
            value={selected}
            onChange={(e) => {
              setStackmatInput(e.target.value);
              setSelected(e.target.value);
            }}
          >
            <option value="">Browser default</option>
            {missing ? <option value={selected}>Not plugged in</option> : null}
            {inputs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </Choice>
        ) : (
          <button
            type="button"
            className="settingsActionButton settingsActionButtonSecondary"
            onClick={() => load(true)}
          >
            Choose input…
          </button>
        )}
      </div>
      {error ? (
        <div className="settingsHintText" role="status">
          {error}
        </div>
      ) : null}
    </>
  );
}
