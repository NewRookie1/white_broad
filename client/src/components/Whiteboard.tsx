import React, { useEffect, useRef, useState } from 'react';
import type { Stroke, User, Point, BBox, Msg } from '../types';
import { SpatialIndex } from '../lib/spatial';

type Viewport = { panX: number; panY: number; scale: number };

function bboxIntersects(a: BBox | null, b: BBox): boolean {
  if (!a) return true;
  return !(a.maxX < b.minX || a.minX > b.maxX || a.maxY < b.minY || a.minY > b.maxY);
}

function worldBBox(vp: Viewport, w: number, h: number): BBox {
  const minX = (-vp.panX) / vp.scale;
  const minY = (-vp.panY) / vp.scale;
  const maxX = (w - vp.panX) / vp.scale;
  const maxY = (h - vp.panY) / vp.scale;
  const m = 200 / vp.scale;
  return { minX: minX - m, minY: minY - m, maxX: maxX + m, maxY: maxY + m };
}

function uid() {
  return (crypto as any).randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2);
}

export default function Whiteboard() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const [strokes, setStrokes] = useState<Map<string, Stroke>>(new Map());
  const strokesRef = useRef<Map<string, Stroke>>(new Map());
  const strokeOrder = useRef<string[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const userIdRef = useRef<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const isAdminRef = useRef(false);
  const [connected, setConnected] = useState(false);
  const [tool, setTool] = useState<'pen' | 'eraser'>('pen');
  const toolRef = useRef<'pen' | 'eraser'>('pen');
  const [color, setColor] = useState('#1a1a1a');
  const colorRef = useRef('#1a1a1a');
  const [width, setWidth] = useState(4);
  const widthRef = useRef(4);
  const [name] = useState(() => 'User-' + Math.floor(Math.random() * 10000));

  const viewport = useRef<Viewport>({ panX: 0, panY: 0, scale: 1 });
  const drawing = useRef<{ id: string; points: Point[]; bbox: BBox | null } | null>(null);
  const pendingPoints = useRef<Point[]>([]);
  const lastSend = useRef<number>(0);
  const spacePressed = useRef(false);
  const panning = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null);
  const cursors = useRef<Map<string, { x: number; y: number; color: string; name: string }>>(new Map());
  const pointer = useRef<{ x: number; y: number; inside: boolean }>({ x: 0, y: 0, inside: false });
  const raf = useRef<number>(0);
  const spatial = useRef(new SpatialIndex(1000));
  const orderMap = useRef<Map<string, number>>(new Map());

  const addToIndex = (stroke: Stroke) => {
    if (!orderMap.current.has(stroke.id)) {
      orderMap.current.set(stroke.id, strokeOrder.current.length);
      strokeOrder.current.push(stroke.id);
    }
    spatial.current.add(stroke);
  };

  useEffect(() => { strokesRef.current = strokes; }, [strokes]);
  useEffect(() => { userIdRef.current = userId; }, [userId]);
  useEffect(() => { isAdminRef.current = isAdmin; }, [isAdmin]);
  useEffect(() => { toolRef.current = tool; }, [tool]);
  useEffect(() => { colorRef.current = color; }, [color]);
  useEffect(() => { widthRef.current = width; }, [width]);

  // WebSocket
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const room = params.get('room') || 'default';
    const adminToken = params.get('admin') || undefined;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host;
    const configured = import.meta.env.VITE_WS_URL;
    let base = `${proto}//${host}`;
    if (configured) {
      const b = configured.replace(/\/+$/, '');
      if (b.startsWith('https://')) base = `wss://${b.slice(8)}`;
      else if (b.startsWith('http://')) base = `ws://${b.slice(7)}`;
      else if (b.startsWith('wss://') || b.startsWith('ws://')) base = b;
      else base = b;
    }
    const ws = new WebSocket(`${base}/ws?room=${encodeURIComponent(room)}`);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      ws.send(JSON.stringify({ type: 'join', user: { name, color: colorRef.current }, adminToken }));
    };
    ws.onclose = () => setConnected(false);
    ws.onerror = () => setConnected(false);

    ws.onmessage = (ev) => {
      let msg: Msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      switch (msg.type) {
        case 'init': {
          setUserId(msg.userId);
          setIsAdmin(msg.isAdmin);
          const m = new Map<string, Stroke>();
          spatial.current.clear();
          orderMap.current.clear();
          strokeOrder.current = [];
          for (const s of msg.strokes) { m.set(s.id, s); addToIndex(s); }
          setStrokes(m);
          setUsers(msg.users);
          for (const u of msg.users) cursors.current.set(u.id, { x: 0, y: 0, color: u.color, name: u.name });
          break;
        }
        case 'user:join': {
          setUsers((prev) => [...prev.filter((u) => u.id !== msg.user.id), msg.user]);
          cursors.current.set(msg.user.id, { x: 0, y: 0, color: msg.user.color, name: msg.user.name });
          break;
        }
        case 'user:leave': {
          setUsers((prev) => prev.filter((u) => u.id !== msg.userId));
          cursors.current.delete(msg.userId);
          break;
        }
        case 'stroke:start': {
          setStrokes((prev) => {
            const next = new Map(prev);
            next.set(msg.stroke.id, msg.stroke);
            return next;
          });
          addToIndex(msg.stroke);
          break;
        }
        case 'stroke:points': {
          setStrokes((prev) => {
            const s = prev.get(msg.strokeId);
            if (!s) return prev;
            const next = new Map(prev);
            const updated = { ...s, points: [...s.points, ...msg.points] };
            if (!updated.bbox) updated.bbox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
            for (const p of msg.points) {
              if (p.x < updated.bbox.minX) updated.bbox.minX = p.x;
              if (p.y < updated.bbox.minY) updated.bbox.minY = p.y;
              if (p.x > updated.bbox.maxX) updated.bbox.maxX = p.x;
              if (p.y > updated.bbox.maxY) updated.bbox.maxY = p.y;
            }
            next.set(msg.strokeId, updated);
            addToIndex(updated);
            return next;
          });
          break;
        }
        case 'stroke:end':
          break;
        case 'cursor': {
          const c = cursors.current.get(msg.userId);
          if (c) { c.x = msg.x; c.y = msg.y; }
          else {
            cursors.current.set(msg.userId, { x: msg.x, y: msg.y, color: '#888', name: 'User' });
          }
          break;
        }
        case 'clear': {
          strokeOrder.current = [];
          orderMap.current.clear();
          spatial.current.clear();
          setStrokes(new Map());
          break;
        }
      }
    };

    return () => { ws.close(); };
  }, [name]);

  // Render loop (once)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
    };
    resize();
    window.addEventListener('resize', resize);

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      const vp = viewport.current;
      const view = worldBBox(vp, w, h);

      ctx.save();
      ctx.setTransform(dpr * vp.scale, 0, 0, dpr * vp.scale, dpr * vp.panX, dpr * vp.panY);

      const grid = 100;
      const startX = Math.floor(view.minX / grid) * grid;
      const startY = Math.floor(view.minY / grid) * grid;
      ctx.strokeStyle = '#eeeeee';
      ctx.lineWidth = 1 / vp.scale;
      ctx.beginPath();
      for (let x = startX; x <= view.maxX; x += grid) {
        ctx.moveTo(x, view.minY);
        ctx.lineTo(x, view.maxY);
      }
      for (let y = startY; y <= view.maxY; y += grid) {
        ctx.moveTo(view.minX, y);
        ctx.lineTo(view.maxX, y);
      }
      ctx.stroke();

      const visible = spatial.current.query(view);
      const ids = [...visible].sort((a, b) => (orderMap.current.get(a) ?? 0) - (orderMap.current.get(b) ?? 0));
      const list = strokesRef.current;
      for (const id of ids) {
        const s = list.get(id);
        if (!s || !s.points.length) continue;
        if (!bboxIntersects(s.bbox, view)) continue;
        ctx.beginPath();
        if (s.tool === 'eraser') {
          ctx.globalCompositeOperation = 'destination-out';
          ctx.strokeStyle = 'rgba(0,0,0,1)';
        } else {
          ctx.globalCompositeOperation = 'source-over';
          ctx.strokeStyle = s.color;
        }
        ctx.lineWidth = s.width / vp.scale;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const pts = s.points;
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';

      const d = drawing.current;
      if (d && d.points.length) {
        const t = toolRef.current;
        ctx.beginPath();
        if (t === 'eraser') {
          ctx.globalCompositeOperation = 'destination-out';
          ctx.strokeStyle = 'rgba(0,0,0,1)';
        } else {
          ctx.globalCompositeOperation = 'source-over';
          ctx.strokeStyle = colorRef.current;
        }
        ctx.lineWidth = widthRef.current / vp.scale;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.moveTo(d.points[0].x, d.points[0].y);
        for (let i = 1; i < d.points.length; i++) ctx.lineTo(d.points[i].x, d.points[i].y);
        ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';
      }

      ctx.restore();

      // Brush outline. A light outer ring plus a dark inner ring keeps it
      // visible on both light and dark parts of the board.
      const p = pointer.current;
      if (p.inside) {
        const radius = Math.max(4, widthRef.current / 2);
        const eraser = toolRef.current === 'eraser';
        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(255,255,255,0.95)';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(0,0,0,0.9)';
        ctx.setLineDash(eraser ? [3, 3] : []);
        ctx.stroke();
        ctx.restore();
      }

      for (const [id, c] of cursors.current) {
        if (id === userIdRef.current) continue;
        const sx = c.x * vp.scale + vp.panX;
        const sy = c.y * vp.scale + vp.panY;
        ctx.fillStyle = c.color;
        ctx.beginPath();
        ctx.arc(sx, sy, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#333';
        ctx.font = '11px system-ui';
        ctx.fillText(c.name, sx + 8, sy - 8);
      }

      raf.current = requestAnimationFrame(draw);
    };

    raf.current = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf.current);
      window.removeEventListener('resize', resize);
    };
  }, []);

  // Keyboard
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.code === 'Space') { spacePressed.current = true; e.preventDefault(); } };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') spacePressed.current = false; };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []);

  const screenToWorld = (sx: number, sy: number) => {
    const vp = viewport.current;
    return { x: (sx - vp.panX) / vp.scale, y: (sy - vp.panY) / vp.scale };
  };

  const flushPoints = (force = false) => {
    const d = drawing.current;
    const ws = wsRef.current;
    if (!d || !ws || ws.readyState !== 1) return;
    const now = performance.now();
    if (!force && pendingPoints.current.length < 4 && now - lastSend.current < 30) return;
    if (!pendingPoints.current.length) return;
    const pts = pendingPoints.current.splice(0);
    lastSend.current = now;
    setStrokes((prev) => {
      const s = prev.get(d.id);
      if (!s) return prev;
      const next = new Map(prev);
      const updated = { ...s, points: [...s.points, ...pts] };
      if (!updated.bbox) updated.bbox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      for (const p of pts) {
        if (p.x < updated.bbox.minX) updated.bbox.minX = p.x;
        if (p.y < updated.bbox.minY) updated.bbox.minY = p.y;
        if (p.x > updated.bbox.maxX) updated.bbox.maxX = p.x;
        if (p.y > updated.bbox.maxY) updated.bbox.maxY = p.y;
      }
      addToIndex(updated);
      next.set(d.id, updated);
      return next;
    });
    ws.send(JSON.stringify({ type: 'stroke:points', strokeId: d.id, points: pts }));
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    pointer.current = { x: sx, y: sy, inside: true };
    if (e.button === 1 || spacePressed.current || e.button === 2) {
      panning.current = { startX: sx, startY: sy, panX: viewport.current.panX, panY: viewport.current.panY };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    const wpt = screenToWorld(sx, sy);
    const id = uid();
    drawing.current = { id, points: [wpt], bbox: { minX: wpt.x, minY: wpt.y, maxX: wpt.x, maxY: wpt.y } };
    pendingPoints.current = [];
    const stroke: Stroke = {
      id,
      userId: userIdRef.current || 'local',
      tool: toolRef.current,
      color: toolRef.current === 'eraser' ? '#000' : colorRef.current,
      width: widthRef.current,
      points: [wpt],
      bbox: { minX: wpt.x, minY: wpt.y, maxX: wpt.x, maxY: wpt.y },
    };
    addToIndex(stroke);
    setStrokes((prev) => {
      const next = new Map(prev);
      next.set(id, stroke);
      return next;
    });
    const ws = wsRef.current;
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: 'stroke:start', stroke: { ...stroke, points: [wpt] } }));
    }
    canvas.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    pointer.current = { x: sx, y: sy, inside: true };
    const wpt = screenToWorld(sx, sy);
    const ws = wsRef.current;
    if (ws && ws.readyState === 1 && Math.random() < 0.25) {
      ws.send(JSON.stringify({ type: 'cursor', x: wpt.x, y: wpt.y }));
    }

    if (panning.current) {
      const p = panning.current;
      viewport.current.panX = p.panX + (sx - p.startX);
      viewport.current.panY = p.panY + (sy - p.startY);
      return;
    }
    const d = drawing.current;
    if (!d) return;
    const last = d.points[d.points.length - 1];
    const dx = wpt.x - last.x; const dy = wpt.y - last.y;
    if (dx * dx + dy * dy < 1) return;
    d.points.push(wpt);
    if (d.bbox) {
      if (wpt.x < d.bbox.minX) d.bbox.minX = wpt.x;
      if (wpt.y < d.bbox.minY) d.bbox.minY = wpt.y;
      if (wpt.x > d.bbox.maxX) d.bbox.maxX = wpt.x;
      if (wpt.y > d.bbox.maxY) d.bbox.maxY = wpt.y;
    }
    pendingPoints.current.push(wpt);
    setStrokes((prev) => {
      const s = prev.get(d.id);
      if (!s) return prev;
      const next = new Map(prev);
      const updated = { ...s, points: [...s.points, wpt], bbox: d.bbox };
      addToIndex(updated);
      next.set(d.id, updated);
      return next;
    });
    flushPoints();
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const canvas = canvasRef.current!;
    try { canvas.releasePointerCapture(e.pointerId); } catch {}
    if (panning.current) { panning.current = null; return; }
    const d = drawing.current;
    if (!d) return;
    if (pendingPoints.current.length) {
      const pts = pendingPoints.current.splice(0);
      const ws = wsRef.current;
      if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'stroke:points', strokeId: d.id, points: pts }));
      setStrokes((prev) => {
        const s = prev.get(d.id);
        if (!s) return prev;
        const next = new Map(prev);
        const updated = { ...s, points: [...s.points, ...pts] };
        addToIndex(updated);
        next.set(d.id, updated);
        return next;
      });
    }
    const ws = wsRef.current;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'stroke:end', strokeId: d.id }));
    drawing.current = null;
  };

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const vp = viewport.current;
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const newScale = Math.min(8, Math.max(0.1, vp.scale * factor));
    vp.panX = sx - (sx - vp.panX) * (newScale / vp.scale);
    vp.panY = sy - (sy - vp.panY) * (newScale / vp.scale);
    vp.scale = newScale;
  };

  const onPointerEnter = (e: React.PointerEvent) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    pointer.current = { x: e.clientX - rect.left, y: e.clientY - rect.top, inside: true };
  };

  const onPointerLeave = () => {
    pointer.current.inside = false;
  };

  const clearBoard = () => {
    const ws = wsRef.current;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'clear' }));
  };

  const resetView = () => {
    viewport.current = { panX: 0, panY: 0, scale: 1 };
  };

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', gap: 8, padding: 8, background: '#fff', borderBottom: '1px solid #ddd', alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 600 }}>Whitebroad</span>
        <span style={{ fontSize: 12, color: connected ? 'green' : 'red' }}>{connected ? 'connected' : 'disconnected'}</span>
        <button onClick={() => setTool('pen')} style={{ fontWeight: tool === 'pen' ? 700 : 400 }}>Pen</button>
        <button onClick={() => setTool('eraser')} style={{ fontWeight: tool === 'eraser' ? 700 : 400 }}>Eraser</button>
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
        <label>Width <input type="range" min={1} max={40} value={width} onChange={(e) => setWidth(Number(e.target.value))} /></label>
        <button onClick={resetView}>Reset view</button>
        {isAdmin && <button onClick={clearBoard} style={{ background: '#e6194b', color: '#fff', border: 'none', padding: '4px 8px', borderRadius: 4 }}>Clear all (admin)</button>}
        <span style={{ marginLeft: 'auto', fontSize: 12 }}>Users: {users.map((u) => u.name).join(', ')}</span>
      </div>
      <canvas
        ref={canvasRef}
        style={{ flex: 1, width: '100%', touchAction: 'none', cursor: 'none', background: '#fff' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        onWheel={onWheel}
        onContextMenu={(e) => e.preventDefault()}
      />
    </div>
  );
}