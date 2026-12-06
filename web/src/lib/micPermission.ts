import { useEffect, useState } from "react";
import { micConstraints } from "./audio";

export type MicState = "unknown" | "prompt" | "granted" | "denied" | "unsupported";

const KEY = "ingleis.micGranted";

/** Microphone permission, asked once when the app opens instead of in the middle of a flow. */
export function useMicPermission() {
  const [state, setState] = useState<MicState>(() =>
    !navigator.mediaDevices?.getUserMedia ? "unsupported" : localStorage.getItem(KEY) ? "granted" : "unknown",
  );

  useEffect(() => {
    if (state === "unsupported") return;
    let status: PermissionStatus | null = null;
    navigator.permissions
      ?.query({ name: "microphone" as PermissionName })
      .then((s) => {
        status = s;
        const apply = () => {
          if (s.state === "granted") localStorage.setItem(KEY, "1");
          if (s.state === "denied") localStorage.removeItem(KEY);
          // Safari can report "prompt" again on every launch even after you allowed it once;
          // the browser will re-ask by itself when a session starts, so don't block the app for it.
          if (s.state === "prompt" && localStorage.getItem(KEY)) return;
          setState(s.state as MicState);
        };
        apply();
        s.onchange = apply;
      })
      .catch(() => setState((cur) => (cur === "unknown" ? "prompt" : cur)));
    return () => {
      if (status) status.onchange = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const request = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia(micConstraints());
      s.getTracks().forEach((t) => t.stop());
      localStorage.setItem(KEY, "1");
      setState("granted");
    } catch {
      localStorage.removeItem(KEY);
      setState("denied");
    }
  };

  return { state, request };
}
