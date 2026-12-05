import { useEffect, useState } from "react";

/** Existing open tabs keep their JS after a build; never auto-reload an active hand. */
export function ClientUpdateNotice() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (import.meta.env.DEV || !import.meta.env.VITE_CLIENT_BUILD_ID) return;
    let alive = true;
    async function check() {
      try {
        const r = await fetch("/build.json", { cache: "no-store" });
        if (!r.ok) return;
        const b = await r.json();
        if (alive && typeof b.id === "string")
          setReady(b.id !== import.meta.env.VITE_CLIENT_BUILD_ID);
      } catch {
        /* Offline/older servers keep the current view. */
      }
    }
    const visible = () => {
      if (!document.hidden) void check();
    };
    void check();
    const timer = setInterval(visible, 30000);
    document.addEventListener("visibilitychange", visible);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);
  return ready ? (
    <div
      role="status"
      aria-label="界面更新提示"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "10px 14px",
        background: "#e8f2eb",
        border: "1px solid #84ac92",
        borderRadius: 8,
        color: "#204a32",
      }}
    >
      界面已更新，刷新后使用最新功能。
      <button type="button" onClick={() => location.reload()}>
        刷新界面
      </button>
    </div>
  ) : null;
}
