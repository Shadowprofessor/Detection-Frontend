"use client";
import { useEffect, useRef, useState, useCallback } from "react";

// ─── Types ───────────────────────────────────────────────────
interface Detection {
  class: string;
  category: string;
  confidence: number;
  bbox: [number, number, number, number];
  alert_level: "critical" | "high" | "medium" | "low";
}

interface WSMessage {
  type: "detection" | "init";
  fps?: number;
  detections?: Detection[];
  bicycle_count?: number;
  human_count?: number;
  animal_count?: number;
  weapon_count?: number;
  vehicle_count?: number;
  suspicious_item_count?: number;
  human_alert?: boolean;
  animal_alert?: boolean;
  weapon_alert?: boolean;
  suspicious?: boolean;
  suspicious_reason?: string;
  snapshot_path?: string;
  ts?: string;
  frame_count?: number;
  latest?: {
    detections: Detection[];
    bicycle_count: number;
    human_alert: boolean;
    animal_alert: boolean;
    weapon_alert: boolean;
  };
}

interface Alert {
  id: number;
  ts: string;
  type: string;
  confidence: number;
  snapshot?: string;
  detail: string;
}

// ─── Constants ───────────────────────────────────────────────
const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";
const STREAM_URL = `${BACKEND}/stream`;
const WS_URL = BACKEND.replace(/^http/, "ws") + "/ws";

// Bounding box colors by category
const BOX_COLORS: Record<string, string> = {
  human: "#00E5FF", // Neon cyan
  bicycle: "#B388FF", // Neon purple
  vehicle: "#FFC400", // Neon yellow
  animal: "#FF9100", // Neon orange
  weapon: "#FF1744", // Neon red
  suspicious_item: "#F50057", // Neon pink
};

const ZOOM_LABELS = ["Wide", "1.5×", "2×", "3×", "4×", "5×"];

// ─── Audio alert ─────────────────────────────────────────────
function playBeep(freq = 880, duration = 180) {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(
      0.001,
      ctx.currentTime + duration / 1000
    );
    osc.start();
    osc.stop(ctx.currentTime + duration / 1000);
  } catch {
    // AudioContext may be blocked until user interaction
  }
}

// ─── Dashboard Component ─────────────────────────────────────
export default function Dashboard() {
  // State
  const [mounted, setMounted] = useState(false);
  const [fps, setFps] = useState(0);
  const [connected, setConnected] = useState(false);
  const [streamError, setStreamError] = useState(false);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [bicycleCount, setBicycleCount] = useState(0);
  const [vehicleCount, setVehicleCount] = useState(0);
  const [humanCount, setHumanCount] = useState(0);
  const [animalCount, setAnimalCount] = useState(0);
  const [weaponCount, setWeaponCount] = useState(0);
  const [detections, setDetections] = useState<Detection[]>([]);
  const [zoom, setZoom] = useState(0);
  const [snapshots, setSnapshots] = useState<string[]>([]);
  const [modalSnap, setModalSnap] = useState<string | null>(null);
  const [alertFilter, setAlertFilter] = useState<
    "all" | "human" | "bicycle" | "vehicle" | "weapon" | "suspicious"
  >("all");
  const [currentTime, setCurrentTime] = useState("");

  // Refs
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const alertIdRef = useRef(0);
  const boxClearTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // ─── Mounting & Clock ──────────────────────────────────────────────
  useEffect(() => {
    setMounted(true);
    const tick = () => setCurrentTime(new Date().toLocaleTimeString());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  // ─── Draw bounding boxes on canvas overlay ──────────────
  const drawBoxes = useCallback((dets: Detection[]) => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;

    const dw = img.clientWidth;
    const dh = img.clientHeight;
    canvas.width = dw;
    canvas.height = dh;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, dw, dh);

    const scaleX = dw / 640;
    const scaleY = dh / 480;

    for (const det of dets) {
      const [x1, y1, x2, y2] = det.bbox;
      const color = BOX_COLORS[det.category] || "#ffffff";
      const sx = x1 * scaleX;
      const sy = y1 * scaleY;
      const sw = (x2 - x1) * scaleX;
      const sh = (y2 - y1) * scaleY;

      // Glow effect
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.shadowColor = color;
      ctx.shadowBlur = 10;
      ctx.strokeRect(sx, sy, sw, sh);
      ctx.shadowBlur = 0;

      // Tactical Corner accents
      const cornerLen = Math.min(sw, sh) * 0.15;
      ctx.lineWidth = 4;
      // Top-left
      ctx.beginPath(); ctx.moveTo(sx, sy + cornerLen); ctx.lineTo(sx, sy); ctx.lineTo(sx + cornerLen, sy); ctx.stroke();
      // Top-right
      ctx.beginPath(); ctx.moveTo(sx + sw - cornerLen, sy); ctx.lineTo(sx + sw, sy); ctx.lineTo(sx + sw, sy + cornerLen); ctx.stroke();
      // Bottom-left
      ctx.beginPath(); ctx.moveTo(sx, sy + sh - cornerLen); ctx.lineTo(sx, sy + sh); ctx.lineTo(sx + cornerLen, sy + sh); ctx.stroke();
      // Bottom-right
      ctx.beginPath(); ctx.moveTo(sx + sw - cornerLen, sy + sh); ctx.lineTo(sx + sw, sy + sh); ctx.lineTo(sx + sw, sy + sh - cornerLen); ctx.stroke();

      // Label background
      const label = `${det.class.toUpperCase()} ${Math.round(det.confidence * 100)}%`;
      ctx.font = "bold 12px 'Inter', sans-serif";
      const tw = ctx.measureText(label).width;
      
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.9;
      // Custom shaped label background
      ctx.beginPath();
      ctx.moveTo(sx, sy - 22);
      ctx.lineTo(sx + tw + 10, sy - 22);
      ctx.lineTo(sx + tw + 16, sy);
      ctx.lineTo(sx, sy);
      ctx.fill();
      
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#000";
      ctx.fillText(label, sx + 5, sy - 6);
    }

    // Clear boxes after 1.2 seconds if no new detections
    if (boxClearTimeoutRef.current) {
      clearTimeout(boxClearTimeoutRef.current);
    }
    boxClearTimeoutRef.current = setTimeout(() => {
      ctx.clearRect(0, 0, dw, dh);
    }, 1200);
  }, []);

  // ─── WebSocket connection ───────────────────────────────
  const connectWS = useCallback(() => {
    try {
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        // Keepalive ping every 25s
        const ping = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send("ping");
          else clearInterval(ping);
        }, 25000);
      };

      ws.onclose = () => {
        setConnected(false);
        // Reconnect after 2s
        setTimeout(connectWS, 2000);
      };

      ws.onerror = () => {
        setConnected(false);
      };

      ws.onmessage = (e) => {
        try {
          const msg: WSMessage = JSON.parse(e.data);

          if (msg.type === "detection" || msg.type === "init") {
            if (msg.fps !== undefined) setFps(msg.fps);

            const dets = msg.detections || msg.latest?.detections;

            // SET counts directly from this frame — resets to 0 when nothing seen
            setHumanCount(msg.human_count ?? 0);
            setAnimalCount(msg.animal_count ?? 0);
            setBicycleCount(msg.bicycle_count ?? 0);
            setVehicleCount(msg.vehicle_count ?? 0);
            setWeaponCount(msg.weapon_count ?? 0);

            if (dets && dets.length > 0) {
              setDetections(dets);
              drawBoxes(dets);
            } else {
              setDetections([]);
            }

            // WEAPON ALERT — urgent double beep
            if (msg.weapon_alert) {
              playBeep(440, 300);
              setTimeout(() => playBeep(440, 300), 350);
              if (Notification.permission === "granted") {
                new Notification("☠ WEAPON DETECTED", {
                  body: `CRITICAL — Camera ESP32_CAM_01 — ${new Date().toLocaleTimeString()}`,
                  icon: "/favicon.ico",
                  requireInteraction: true,
                });
              }
            }

            // Suspicious activity alert
            if (msg.suspicious && msg.suspicious_reason) {
              playBeep(660, 250);
              if (Notification.permission === "granted") {
                const reasons: Record<string, string> = {
                  weapon_detected: "⚠ Weapon spotted in frame",
                  person_with_weapon: "⚠ Person holding weapon",
                  person_near_bicycle: "🚲 Person near bicycle — possible theft",
                  person_with_suspicious_item: "🎒 Person with suspicious item",
                  person_near_animal: "🐾 Person interacting with animal",
                  multi_category_scene: "👁 Multiple object types detected",
                };
                new Notification("🚨 Suspicious Activity", {
                  body: reasons[msg.suspicious_reason] || msg.suspicious_reason,
                  icon: "/favicon.ico",
                });
              }
            }

            if (msg.human_alert && !msg.weapon_alert && !msg.suspicious) {
              playBeep(880, 200);
            }

            if (msg.snapshot_path) {
              setSnapshots((s) =>
                [BACKEND + msg.snapshot_path!, ...s].slice(0, 20)
              );
            }

            // Add to alert list only when detections exist
            if (dets && dets.length > 0) {
              const type = msg.weapon_alert
                ? "weapon"
                : msg.suspicious
                  ? "suspicious"
                  : msg.human_alert
                    ? "human"
                    : msg.animal_alert
                      ? "animal"
                      : msg.vehicle_count && msg.vehicle_count > 0 
                        ? "vehicle"
                        : "bicycle";
              const topConf = Math.max(...dets.map((d) => d.confidence));
              setAlerts((prev) =>
                [
                  {
                    id: ++alertIdRef.current,
                    ts: new Date().toLocaleTimeString(),
                    type,
                    confidence: topConf,
                    snapshot: msg.snapshot_path
                      ? BACKEND + msg.snapshot_path
                      : undefined,
                    detail: dets.map((d) => d.class).join(", "),
                  },
                  ...prev,
                ].slice(0, 100)
              );
            }
          }
        } catch {
          // Ignore malformed messages
        }
      };
    } catch {
      setTimeout(connectWS, 3000);
    }
  }, [drawBoxes]);

  useEffect(() => {
    connectWS();
    // Request notification permission
    if (typeof Notification !== "undefined") {
      Notification.requestPermission();
    }
    return () => wsRef.current?.close();
  }, [connectWS]);

  // ─── Zoom control ──────────────────────────────────────
  const setZoomLevel = async (level: number) => {
    setZoom(level);
    try {
      await fetch(
        `${BACKEND}/cmd/zoom?level=${level}&camera_id=ESP32_CAM_01`,
        { method: "POST" }
      );
    } catch {
      // Backend might be unreachable
    }
  };

  const triggerAF = async () => {
    try {
      await fetch(`${BACKEND}/cmd/af?camera_id=ESP32_CAM_01`, {
        method: "POST",
      });
    } catch {
      // Ignore
    }
  };

  if (!mounted) return null; // Fix hydration mismatch

  // ─── Filtered alerts ───────────────────────────────────
  const filteredAlerts =
    alertFilter === "all"
      ? alerts
      : alerts.filter((a) => a.type === alertFilter);

  // ─── Render ────────────────────────────────────────────
  return (
    <>
      {/* ── Top Bar ── */}
      <div className="topbar glass">
        <div className="topbar-logo">
          <div className="logo-pulse"></div>
          <span>OMNI-SIGHT</span>
        </div>
        <span
          className={`status-badge ${connected ? "status-live" : "status-offline"}`}
        >
          {connected ? "● LIVE" : "○ OFFLINE"}
        </span>
        <span className="cam-id">ESP32_CAM_01</span>
        
        <div className="stats-marquee">
          <span>
            FPS: <b className="highlight-text">{fps.toFixed(1)}</b>
          </span>
          <span>
            ZOOM: <b className="highlight-text">{ZOOM_LABELS[zoom]}</b>
          </span>
        </div>

        <div className="stats">
          <span className="stat-pill">
            👤 <b>{humanCount}</b>
          </span>
          <span className="stat-pill">
            🚲 <b>{bicycleCount}</b>
          </span>
          <span className="stat-pill">
            🚗 <b>{vehicleCount}</b>
          </span>
          <span className={`stat-pill ${weaponCount > 0 ? "danger" : ""}`}>
            🔪 <b>{weaponCount}</b>
          </span>
        </div>
      </div>

      {/* ── Main Grid ── */}
      <div className="main-grid">
        {/* ── Video Panel ── */}
        <div className="panel glass">
          <div className="panel-header">
            <div className="panel-title">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
              FEED — MJPEG {connected ? `@ ${fps.toFixed(0)}fps` : ""}
            </div>
            <div className="timestamp-badge">{currentTime}</div>
          </div>

          <div className="video-container">
            {streamError ? (
              <div className="offline-overlay">
                <div className="icon">📡</div>
                <div className="offline-text">SIGNAL LOST</div>
                <div className="offline-subtext">
                  Waiting for ESP32-CAM connection...
                </div>
              </div>
            ) : (
              <>
                {/* THE VIDEO: browser loads MJPEG natively via <img> */}
                <img
                  ref={imgRef}
                  src={STREAM_URL}
                  alt="Live surveillance feed"
                  onError={() => setStreamError(true)}
                  onLoad={() => setStreamError(false)}
                />
                {/* Transparent canvas for bounding box overlay */}
                <canvas ref={canvasRef} />
              </>
            )}

            {/* Recording indicator */}
            {connected && !streamError && (
              <div className="recording-dot">REC</div>
            )}
            
            {/* Tactical grid overlay */}
            <div className="tactical-grid"></div>
          </div>

          {/* ── Zoom Controls ── */}
          <div className="controls-bar">
            <div className="control-group">
              <label>ZOOM</label>
              <input
                type="range"
                min={0}
                max={5}
                value={zoom}
                onChange={(e) => setZoomLevel(Number(e.target.value))}
              />
            </div>
            <div className="zoom-buttons">
              {ZOOM_LABELS.map((label, i) => (
                <button
                  key={i}
                  className={`zoom-btn ${zoom === i ? "active" : ""}`}
                  onClick={() => setZoomLevel(i)}
                >
                  {label}
                </button>
              ))}
              <button className="af-btn" onClick={triggerAF}>
                AUTOFOCUS
              </button>
            </div>
          </div>
        </div>

        {/* ── Right Panel: Stats + Alerts ── */}
        <div className="side-panel">
          {/* Stat Cards */}
          <div className="stat-cards">
            <div className="stat-card green glass">
              <div className="stat-icon">👤</div>
              <div className="stat-info">
                <div className="stat-label">HUMANS</div>
                <div className="stat-value">{humanCount}</div>
              </div>
            </div>
            <div className="stat-card purple glass">
              <div className="stat-icon">🚲</div>
              <div className="stat-info">
                <div className="stat-label">CYCLES</div>
                <div className="stat-value">{bicycleCount}</div>
              </div>
            </div>
          </div>

          {/* Alert Filter Tabs */}
          <div className="filter-tabs glass">
            {(["all", "human", "bicycle", "vehicle", "weapon", "suspicious"] as const).map((f) => (
              <button
                key={f}
                className={`filter-tab ${alertFilter === f ? "active" : ""}`}
                onClick={() => setAlertFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>

          {/* Alert Feed */}
          <div className="alert-feed glass">
            {filteredAlerts.map((alert) => (
              <div
                key={alert.id}
                className={`alert-item ${alert.type} ${alert.snapshot ? "clickable" : ""}`}
                onClick={() =>
                  alert.snapshot && setModalSnap(alert.snapshot)
                }
              >
                <div className="alert-content">
                  <span className={`alert-badge type-${alert.type}`}>
                    {alert.type}
                  </span>
                  <span className="alert-detail">{alert.detail}</span>
                </div>
                <div className="alert-meta">
                  <div className="alert-time">{alert.ts}</div>
                  <div className="alert-conf">{Math.round(alert.confidence * 100)}%</div>
                </div>
              </div>
            ))}
            {filteredAlerts.length === 0 && (
              <div className="empty-state">
                <div className="empty-icon">✓</div>
                {connected
                  ? "SYSTEM NOMINAL - NO ALERTS"
                  : "AWAITING CONNECTION"}
              </div>
            )}
          </div>
        </div>

        {/* ── Snapshot Gallery (full width bottom) ── */}
        {snapshots.length > 0 && (
          <div className="snapshot-gallery glass">
            <div className="panel-header" style={{ marginBottom: "12px" }}>
              <div className="panel-title">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
                SUSPICIOUS CAPTURES ({snapshots.length})
              </div>
            </div>
            <div className="snapshot-strip">
              {snapshots.map((src, i) => (
                <div key={i} className="snapshot-wrapper" onClick={() => setModalSnap(src)}>
                  <img src={src} alt={`Detection snapshot ${i + 1}`} className="snapshot-thumb" />
                  <div className="snapshot-overlay">VIEW</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ── Snapshot Modal ── */}
      {modalSnap && (
        <div className="modal-overlay" onClick={() => setModalSnap(null)}>
          <div className="modal-content">
            <img src={modalSnap} alt="Detection snapshot" />
            <button className="modal-close">×</button>
          </div>
        </div>
      )}
    </>
  );
}
