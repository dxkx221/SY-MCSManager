export function registerStaticWorker() {
  if (import.meta.env.DEV || !("serviceWorker" in navigator)) return;

  navigator.serviceWorker
    .register("/sw.js", { scope: "/", updateViaCache: "none" })
    .catch((err) => {
      console.warn("[static-cache] register failed:", err?.message || err);
    });
}
