import { useEffect, useRef } from "react";

// A sheet or full-screen picker should close on the browser's (or phone's) Back button, not take you out of the page underneath.
// While anything of this kind is open there is one extra history entry; Back removes it and closes whatever is open.
const open = new Set<() => void>();
let pushed = false;

function onPop() {
  pushed = false;
  window.removeEventListener("popstate", onPop);
  for (const close of [...open]) close();
}

export function useBackToClose(onClose: () => void) {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    const close = () => latest.current();
    open.add(close);
    if (!pushed) { history.pushState(history.state, ""); pushed = true; window.addEventListener("popstate", onPop); }
    return () => {
      open.delete(close);
      // one overlay may hand over to the next in the same moment, so wait a beat before giving up the extra entry
      window.setTimeout(() => {
        if (open.size === 0 && pushed) { pushed = false; window.removeEventListener("popstate", onPop); history.back(); }
      }, 0);
    };
  }, []);
}
