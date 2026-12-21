import "./polyfills.js"; // first: older TVs and phones lack a few features the PDF reader uses
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "./lib/auth";
import { ApiError } from "./lib/api";
import App from "./App";
import { DialogHost } from "./lib/dialog";
import { replayProgress } from "./lib/offline";
import { flushOutbox } from "./lib/outbox";
import { flushReadingTime } from "./lib/readingTime";
import "./index.css";

// Retry network blips and server errors a couple of times, but never a 4xx (retrying a 404 or 403 just delays the message).
const qc = new QueryClient({
  defaultOptions: { mutations: { networkMode: "always" }, queries: { networkMode: "always", refetchOnWindowFocus: false, staleTime: 120_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status < 500) } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <BrowserRouter>
        <AuthProvider>
          <App />
          <DialogHost />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);

// offline support (production only: in development the service worker would hide your changes)
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => {}); });
}
const syncNow = async () => {
  void replayProgress();
  void flushReadingTime();
  if (await flushOutbox()) { void qc.invalidateQueries({ queryKey: ["bookmarks"] }); void qc.invalidateQueries({ queryKey: ["highlights"] }); }
};
window.addEventListener("online", () => { void syncNow(); });
void syncNow();
