import { useCallback, useEffect, useRef, useState } from "react";
import type { PublicRoom } from "../lib/game";
import { createRenderer, canMove } from "../lib/renderer";
import { createHorrorAudio } from "../lib/audio";

type Session = { code: string; token: string };
type View = { x: number; z: number; yaw: number; pitch: number };
const COLORS = ["#f3d16b", "#84c7c1", "#cc9dca", "#ee9a78"];
const SESSION_KEY = "dorm404-session-v2";
function Icon({ kind, size = 20 }: { kind: string; size?: number }) {
  const paths: Record<string, React.ReactNode> = {
    exit: <path d="M10 4H4v16h6M14 8l4 4-4 4M9 12h9" />,
    people: <><circle cx="9" cy="8" r="3" /><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6M17 14a5 5 0 0 1 4 5v1" /></>,
    link: <path d="m10 13 4-4M9 16l-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0M15 8l2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(0 -1) scale(.94)" />,
    light: <path d="m13 2-8 12h6l-1 8 9-13h-7l1-7Z" />,
    help: <><circle cx="12" cy="12" r="9" /><path d="M9.2 8a3 3 0 0 1 5.6 1.5c0 2-2.8 2.2-2.8 4M12 17h.01" /></>,
    pause: <path d="M8 5v14M16 5v14" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    heart: <path d="M12 20 3.5 11.5a5 5 0 0 1 7-7L12 6l1.5-1.5a5 5 0 0 1 7 7L12 20Z" />,
    hand: <path d="M8 13V5a2 2 0 0 1 4 0v6-8a2 2 0 0 1 4 0v8-5a2 2 0 0 1 4 0v10c0 4-3 6-7 6h-1c-3 0-4-2-6-5l-3-5a2 2 0 0 1 3-2l2 3Z" />,
    expand: <path d="M8 3H3v5M16 3h5v5M21 16v5h-5M8 21H3v-5" />,
    rotate: <><rect x="8" y="3" width="9" height="18" rx="2" transform="rotate(-32 12 12)"/><path d="M4 6H1V3M1 6a11 11 0 0 1 9-5M20 18h3v3M23 18a11 11 0 0 1-9 5"/></>,
    run: <><circle cx="15" cy="4" r="2"/><path d="m12 8 4 3 4-1M12 8l-4 5-4-1M12 8l2 7-5 6M14 15l5 2 1 4"/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[kind] || paths.help}</svg>;
}
function Rules({ close, playing }: { close: () => void; playing?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; d?.showModal(); return () => d?.close(); }, []);
  return <dialog ref={ref} className="rules-dialog" onCancel={close}><button className="icon-button modal-close" onClick={close} aria-label="关闭说明"><Icon kind="close" /></button><div className="eyebrow">SURVIVAL MANUAL / 生存须知</div><h2>记住，别落单。</h2><p className="muted">1–4 人合作 · 一局 7 分钟 · 手机和电脑互通</p><ol className="rule-list"><li><span>01</span><div><strong>让灯重新亮起来</strong><p>找到三台发电机，靠近后互动启动。全部启动后，找到绿色出口并互动离开。</p></div></li><li><span>02</span><div><strong>安静比速度更重要</strong><p>你只有三格生命。实体能看见你，也会听到附近的冲刺声。用墙壁挡住视线，保持体力。</p></div></li><li><span>03</span><div><strong>把室友带回去</strong><p>倒地后无法移动。室友靠近互动可以救援；全员倒地，或时间耗尽，探索失败。</p></div></li></ol><div className="control-guide"><div><b>电脑</b><span>WASD 移动 · 方向键转向<br />拖动视角 · Shift 冲刺 · E 互动</span></div><div><b>手机</b><span>左侧摇杆移动 · 右侧滑动转向<br />按住冲刺 · 点击互动</span></div></div>{playing && <p className="warning-text">说明打开时，小队探索仍在继续。</p>}<button className="button primary full" onClick={close}>记住了，出发</button></dialog>;
}
function Corridor() {
  return <div className="corridor-art" aria-hidden="true"><div className="corridor-ceiling" /><div className="corridor-floor" /><div className="corridor-wall left" /><div className="corridor-wall right" /><div className="corridor-end" /><div className="ceiling-light one" /><div className="ceiling-light two" /><div className="ceiling-light three" /><div className="exit-sign">EXIT 门</div><div className="door-frame" /><div className="entity"><i /></div><div className="art-grain" /><div className="art-vignette" /><div className="camera-caption">CAM 04 <span>● REC</span></div><div className="art-caption">这里的走廊，比记忆里长了一点。</div></div>;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [room, setRoom] = useState<PublicRoom | null>(null);
  const [name, setName] = useState(""); const [code, setCode] = useState("");
  const [mode, setMode] = useState<"create" | "join">("create");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [rules, setRules] = useState(false); const [paused, setPaused] = useState(false); const [ready, setReady] = useState(false);
  const [sound, setSound] = useState(true); const [now, setNow] = useState(Date.now()); const [shareUrl, setShareUrl] = useState("");
  const [joyDisplay, setJoyDisplay] = useState({ x: 0, z: 0 });
  const [rotateDismissed, setRotateDismissed] = useState(false);
  const [fullScreenAvailable, setFullScreenAvailable] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const [sprinting, setSprinting] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null); const roomRef = useRef<PublicRoom | null>(null); const sessionRef = useRef<Session | null>(null);
  const viewRef = useRef<View>({ x: 1.5, z: 1.5, yaw: 0, pitch: 0 }); const initializedRef = useRef("");
  const keysRef = useRef(new Set<string>()); const joyRef = useRef({ x: 0, z: 0 }); const joyPointerRef = useRef<number | null>(null);
  const sprintRef = useRef(false); const pausedRef = useRef(false); const seqRef = useRef(0); const clockOffsetRef = useRef(0);
  const latestServerRef = useRef(0); const inflightRef = useRef(false); const commandRef = useRef(false); const generationRef = useRef(0);
  const lookRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const audioRef = useRef<ReturnType<typeof createHorrorAudio> | null>(null);
  const sentPosesRef = useRef(new Map<number, View>());
  const lastAckRef = useRef(0);
  const lastSignalRef = useRef(0);
  const errorUntilRef = useRef(0);
  const actionRef = useRef<(action: string, extra?: Record<string, unknown>) => Promise<void>>(async () => {});

  const clearControls = useCallback(() => { keysRef.current.clear(); joyRef.current = { x: 0, z: 0 }; joyPointerRef.current = null; sprintRef.current = false; lookRef.current = null; setJoyDisplay({ x: 0, z: 0 });setSprinting(false); }, []);
  const applyRoom = useCallback((incoming: PublicRoom) => {
    if (incoming.serverNow < latestServerRef.current) return;
    latestServerRef.current = incoming.serverNow; clockOffsetRef.current = incoming.serverNow - Date.now(); lastSignalRef.current = Date.now();
    const me = incoming.players.find(p => p.id === incoming.ownId); const initKey = `${incoming.code}:${incoming.phase}`;
    if (me) {
      seqRef.current = Math.max(seqRef.current, me.seq || 0);
      if (initializedRef.current !== initKey) { viewRef.current = {x:me.x,z:me.z,yaw:me.yaw,pitch:0};sentPosesRef.current.clear();lastAckRef.current=me.seq; }
      else if (me.downed || me.escaped) { viewRef.current.x=me.x;viewRef.current.z=me.z; }
      else if (me.seq > lastAckRef.current) {
        const sent=sentPosesRef.current.get(me.seq);
        if(sent){const correctedX=viewRef.current.x+me.x-sent.x;const correctedZ=viewRef.current.z+me.z-sent.z;if(canMove(incoming.world.grid,correctedX,correctedZ)){viewRef.current.x=correctedX;viewRef.current.z=correctedZ;}else{viewRef.current.x=me.x;viewRef.current.z=me.z;}}
        lastAckRef.current=me.seq;for(const seq of sentPosesRef.current.keys())if(seq<=me.seq)sentPosesRef.current.delete(seq);
      }
    }
    initializedRef.current = initKey; roomRef.current = incoming; setRoom(incoming); if(Date.now()>errorUntilRef.current)setError("");
  }, []);
  const saveSession = useCallback((value: Session | null) => { generationRef.current++; sessionRef.current = value; setSession(value); latestServerRef.current = 0; initializedRef.current = ""; seqRef.current = 0; sentPosesRef.current.clear(); lastAckRef.current=0; try { if (value) sessionStorage.setItem(SESSION_KEY, JSON.stringify(value)); else sessionStorage.removeItem(SESSION_KEY); } catch {} }, []);
  useEffect(() => {
    const roomCode = new URLSearchParams(window.location.search).get("room")?.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
    try { setName(localStorage.getItem("dorm404-name") || ""); const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null"); if (saved?.code && saved?.token && (!roomCode || saved.code === roomCode)) saveSession(saved); } catch {}
    if (roomCode) { setCode(roomCode); setMode("join"); } setReady(true);setFullScreenAvailable(typeof document.documentElement.requestFullscreen==="function");
    audioRef.current = createHorrorAudio(); return () => { audioRef.current?.destroy(); };
  }, [saveSession]);
  useEffect(()=>{const onFullScreen=()=>{setFullScreen(!!document.fullscreenElement);clearControls();};document.addEventListener("fullscreenchange",onFullScreen);return()=>document.removeEventListener("fullscreenchange",onFullScreen);},[clearControls]);
  useEffect(()=>{document.body.classList.toggle("in-play",room?.phase==="playing");return()=>document.body.classList.remove("in-play");},[room?.phase]);
  useEffect(() => { audioRef.current?.setEnabled(sound); }, [sound]);
  const request = useCallback(async (body?: Record<string, unknown>, current?: Session | null) => {
    const s = current === undefined ? sessionRef.current : current;
    const url = body ? "/api/game" : `/api/game?code=${encodeURIComponent(s?.code || "")}&token=${encodeURIComponent(s?.token || "")}`;
    if(body?.action==="input"){const input=body.input as View & {seq:number};sentPosesRef.current.set(input.seq,{x:input.x,z:input.z,yaw:input.yaw,pitch:input.pitch||0});if(sentPosesRef.current.size>30)sentPosesRef.current.delete(sentPosesRef.current.keys().next().value!);}
    const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),8000);
    try {
      const response = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...s, ...body }), cache: "no-store",signal:controller.signal } : { cache: "no-store",signal:controller.signal });
      let data: {room:PublicRoom|null;token?:string;error?:string}; try { data = await response.json() as typeof data; } catch { throw new Error("连接暂时中断，正在重试。"); }
      if (!response.ok) { if ((!body||body.action==="input") && [401,403,404,410].includes(response.status)) { saveSession(null); setRoom(null); roomRef.current = null; } throw new Error(data.error || "信号不稳定，请稍后再试。"); }
      return data;
    } catch(e){if(e instanceof Error&&e.name==="AbortError")throw new Error("信号超时，正在重新连接。请稍等。");throw e;} finally{clearTimeout(timeout);}
  }, [saveSession]);
  const act = useCallback(async (action: string, extra: Record<string, unknown> = {}) => {
    if (commandRef.current) return;
    if (action === "create" || action === "join") { if (!name.trim()) { setError("先留个称呼，方便室友找到你。"); return; } if (action === "join" && code.length !== 6) { setError("请输入 6 位房间码。"); return; } }
    void audioRef.current?.unlock(); commandRef.current = true; setBusy(true); setError("");
    try {
      if (action === "interact" && roomRef.current?.phase === "playing") { const pre = await request({ action: "input", input: { ...viewRef.current, sprint: sprintRef.current || keysRef.current.has("Shift"), seq: ++seqRef.current } }); if (pre.room) applyRoom(pre.room); }
      const result = await request({ action, ...((action === "create" || action === "join") ? { name: name.trim(), code: action === "join" ? code : undefined } : {}), ...extra });
      if (result.token && result.room) { saveSession({ code: result.room.code, token: result.token }); try { localStorage.setItem("dorm404-name", name.trim()); } catch {} }
      if (action === "leave") { saveSession(null); setRoom(null); roomRef.current = null; clearControls(); setPaused(false); }
      else if (result.room) { applyRoom(result.room); if (action === "start" || action === "restart") setPaused(false); }
    } catch (e) { errorUntilRef.current=Date.now()+4500;setError(e instanceof Error ? e.message : "连接失败，请再试一次。"); } finally { setBusy(false); commandRef.current = false; }
  }, [name, code, request, applyRoom, saveSession, clearControls]);
  actionRef.current = act;
  useEffect(() => {
    if (!session) return; let disposed = false; let timer: ReturnType<typeof setTimeout>; const generation = generationRef.current;
    const poll = async () => {
      if (disposed) return; if (inflightRef.current || commandRef.current) { timer = setTimeout(poll, 100); return; } inflightRef.current = true;
      try {
        const own = roomRef.current?.players.find(p => p.id === roomRef.current?.ownId);
        const body = roomRef.current?.phase === "playing" && own && !own.downed && !own.escaped ? { action: "input", input: { ...viewRef.current, sprint: !pausedRef.current && (sprintRef.current || keysRef.current.has("Shift")), seq: ++seqRef.current } } : undefined;
        const data = await request(body, session); if (!disposed && generation === generationRef.current && data.room) applyRoom(data.room);
      } catch (e) { if (!disposed) setError(e instanceof Error ? e.message : "信号中断，正在重新连接。"); }
      finally { inflightRef.current = false; if (!disposed) timer = setTimeout(poll, roomRef.current?.phase === "playing" ? 400 : 1100); }
    }; void poll(); return () => { disposed = true; clearTimeout(timer); };
  }, [session, request, applyRoom]);
  useEffect(() => { pausedRef.current = paused || rules; if (paused || rules) { clearControls(); document.exitPointerLock?.(); } }, [paused, rules, clearControls]);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(id); }, []);
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (roomRef.current?.phase !== "playing" || /INPUT|TEXTAREA/.test((e.target as HTMLElement)?.tagName || "")) return;
      if (e.key === "Escape") { setPaused(p => !p); clearControls(); return; } if (pausedRef.current) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key; if (["w","a","s","d","ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Shift","e"," "].includes(key)) e.preventDefault(); keysRef.current.add(key); if (key === "e" && !e.repeat) void actionRef.current("interact");
    };
    const keyup = (e: KeyboardEvent) => { keysRef.current.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key); };
    const visibility = () => { if (document.hidden) clearControls(); };
    window.addEventListener("keydown", keydown); window.addEventListener("keyup", keyup); window.addEventListener("blur", clearControls); document.addEventListener("visibilitychange", visibility);
    return () => { window.removeEventListener("keydown", keydown); window.removeEventListener("keyup", keyup); window.removeEventListener("blur", clearControls); document.removeEventListener("visibilitychange", visibility); };
  }, [clearControls]);
  useEffect(() => {
    if (room?.phase !== "playing" || !canvasRef.current) { audioRef.current?.update({ playing:false,moving:false,sprinting:false,danger:0,hp:3 }); return; }
    const canvas = canvasRef.current; const renderer = createRenderer(canvas); let frame = 0; let previous = performance.now();
    const draw = (t: number) => {
      const dt = Math.min((t - previous) / 1000, .045); previous = t; const current = roomRef.current; const own = current?.players.find(p => p.id === current.ownId); let moving = false;
      if (current && own) {
        const view = viewRef.current;
        if (!pausedRef.current && !own.downed && !own.escaped && !document.hidden && Date.now()-lastSignalRef.current<8000) {
          const keys = keysRef.current; view.yaw += ((keys.has("ArrowRight") ? 1 : 0) - (keys.has("ArrowLeft") ? 1 : 0)) * dt * 1.8;
          let forward = (keys.has("w") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("s") || keys.has("ArrowDown") ? 1 : 0) - joyRef.current.z;
          let strafe = (keys.has("d") ? 1 : 0) - (keys.has("a") ? 1 : 0) + joyRef.current.x; const length = Math.hypot(forward, strafe); if (length > 1) { forward /= length; strafe /= length; }
          const speed = (sprintRef.current || keys.has("Shift")) && own.stamina > 5 ? 3.4 : 2.1;
          const dx = (Math.cos(view.yaw) * forward - Math.sin(view.yaw) * strafe) * speed * dt; const dz = (Math.sin(view.yaw) * forward + Math.cos(view.yaw) * strafe) * speed * dt;
          if (canMove(current.world.grid, view.x + dx, view.z)) view.x += dx; if (canMove(current.world.grid, view.x, view.z + dz)) view.z += dz; moving = length > .05;
        }
        renderer.render({ room: current, player: view, time: t, moving });
        const nearest = Math.min(...current.world.enemies.map(e => Math.hypot(e.x-view.x,e.z-view.z)), 12);
        audioRef.current?.update({playing:!document.hidden,moving,sprinting:sprintRef.current||keysRef.current.has("Shift"),danger:Math.max(0,1-nearest/7),hp:own.hp});
      } frame = requestAnimationFrame(draw);
    }; frame = requestAnimationFrame(draw);
    const mousemove = (e: MouseEvent) => { if (document.pointerLockElement === canvas && !pausedRef.current) {viewRef.current.yaw += e.movementX * .003;viewRef.current.pitch=Math.max(-.55,Math.min(.55,viewRef.current.pitch-e.movementY*.003));} };
    const resize = () => {renderer.resize();clearControls();}; window.addEventListener("mousemove", mousemove); window.addEventListener("resize", resize);window.visualViewport?.addEventListener("resize",resize);
    return () => { cancelAnimationFrame(frame); renderer.destroy(); window.removeEventListener("mousemove", mousemove); window.removeEventListener("resize", resize);window.visualViewport?.removeEventListener("resize",resize); if (document.pointerLockElement === canvas) document.exitPointerLock?.(); };
  }, [room?.phase]);
  const share = async () => { if (!room) return; const url = `${window.location.origin}/?room=${room.code}`; try { await navigator.clipboard.writeText(url); setNotice("邀请链接已复制，发给室友就能加入。"); setTimeout(() => setNotice(""), 3500); } catch { setShareUrl(url); } };
  const toggleFullScreen=async()=>{clearControls();try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{setNotice("当前浏览器暂不支持全屏，可以直接横屏游玩。");setTimeout(()=>setNotice(""),4000);}};
  const setJoystick = (e: React.PointerEvent<HTMLDivElement>) => { const rect = e.currentTarget.getBoundingClientRect();const radius=rect.width*.31; let x = (e.clientX - rect.left - rect.width / 2) / radius; let z = (e.clientY - rect.top - rect.height / 2) / radius; const d = Math.hypot(x,z); if (d>1) {x/=d;z/=d;}if(d<.1){x=0;z=0;}joyRef.current={x,z};setJoyDisplay({x,z}); };
  const releaseJoy = () => { joyPointerRef.current=null;joyRef.current={x:0,z:0};setJoyDisplay({x:0,z:0}); };
  const me = room?.players.find(p => p.id === room.ownId); const host = !!room && room.hostId === room.ownId; const playing = room?.phase === "playing";
  const remaining = room ? Math.min(420,Math.max(0,Math.ceil((room.deadline-now-clockOffsetRef.current)/1000))) : 0;
  const minutes = `${Math.floor(remaining/60).toString().padStart(2,"0")}:${(remaining%60).toString().padStart(2,"0")}`;
  const allReady = room?.players.every(p => p.id === room.hostId || p.ready);
  const reachable=(x:number,z:number)=>{if(!room)return false;const view=viewRef.current;const distance=Math.hypot(x-view.x,z-view.z);if(distance>=1.3)return false;const steps=Math.max(1,Math.ceil(distance*8));for(let i=1;i<=steps;i++){const gx=Math.floor(view.x+(x-view.x)*i/steps);const gz=Math.floor(view.z+(z-view.z)*i/steps);if(room.world.grid[gz]?.[gx]!==".")return false;}return true;};
  const nearby = room?.world.generators.find(g => !g.active && reachable(g.x,g.z));
  const nearDowned = room?.players.find(p=>p.id!==me?.id&&p.downed&&reachable(p.x,p.z));
  const nearExit = room && reachable(room.world.exit.x,room.world.exit.z);
  const interactText = nearDowned ? `救援 ${nearDowned.name}` : nearby ? "启动发电机" : nearExit ? (room!.stats.activated===3 ? "离开后室" : "出口尚未供电") : "互动 / 救援";

  return <main className={playing ? "app playing" : "app"}>
    {!playing && <header className="site-header"><a className="brand" href="/" aria-label="后室首页"><span className="brand-mark">四</span><span>后室 <i>/</i> 404 寝室</span></a><button className="quiet-button" onClick={()=>setRules(true)}><Icon kind="help"/><span>生存须知</span></button></header>}
    {!room && <section className="landing"><div className="landing-story"><div className="eyebrow"><span className="live-dot"/>MULTIPLAYER CO-OP HORROR</div><h1>熄灯之后，<br/>寝室<span>不见了。</span></h1><p className="intro">一条没有尽头的走廊。三台失灵的发电机。<br/>还有你们四个，以及……别的东西。</p><Corridor/><div className="landing-meta"><span><Icon kind="people" size={17}/>1–4 人在线合作</span><span>电脑 / 手机互通</span><span>7 分钟逃生</span></div></div><aside className="entry-card"><div className="entry-topline"><span className="yellow-square"/>信号接入中<span className="mono">CH. 404</span></div><h2>还有人醒着吗？</h2><p className="muted">叫上室友，一起找到出口。</p><div className="entry-tabs" role="tablist" aria-label="进入方式"><button role="tab" aria-selected={mode==="create"} className={mode==="create"?"active":""} onClick={()=>setMode("create")}>建立小队</button><button role="tab" aria-selected={mode==="join"} className={mode==="join"?"active":""} onClick={()=>setMode("join")}>加入小队</button></div><form onSubmit={e=>{e.preventDefault();void act(mode);}}><label className="field-label" htmlFor="nickname">你的呼号</label><input id="nickname" autoComplete="nickname" placeholder="室友平时怎么叫你" maxLength={12} value={name} onChange={e=>setName(e.target.value)}/>{mode==="join"&&<><label className="field-label" htmlFor="room-code">6 位房间码</label><input id="room-code" className="code-input" autoCapitalize="characters" autoComplete="off" placeholder="例如 ABC123" maxLength={6} value={code} onChange={e=>setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,""))}/></>}<button className="button primary full" disabled={busy||!ready||!!session} type="submit">{busy||session?"正在接通信号…":mode==="create"?"建立探索小队":"接入室友的信号"}<Icon kind="exit"/></button></form><div className="entry-note"><span>连接提示</span><p>不用下载，也不用同一个 Wi-Fi。<br/>创建房间后，把邀请链接发给室友。</p></div><div className="danger-note">建议戴上耳机，和室友保持语音联系。<br/><small>本游戏含昏暗场景与追逐元素。</small></div></aside></section>}
    {room?.phase==="lobby"&&<section className="lobby"><div className="lobby-heading"><div><div className="eyebrow">WAITING FOR SURVIVORS</div><h1>在这里，集合。</h1><p className="muted">灯还亮着。确认人齐了，再开门。</p></div><div className="room-invite"><span>房间码</span><strong>{room.code}</strong><button className="button secondary" onClick={share}><Icon kind="link"/>复制邀请</button></div></div><div className="squad-grid">{Array.from({length:4},(_,i)=>{const p=room.players[i];return <div className={`squad-card ${p?"occupied":"vacant"}`} key={p?.id||i} style={{"--player-color":COLORS[p?.color??i]} as React.CSSProperties}><div className="slot-number">0{i+1}<span>{p?p.id===room.hostId?"队长":p.ready?"已准备":"等待准备":"等待接入"}</span></div><div className="survivor-avatar"><div className="avatar-head"/><div className="avatar-body"/><div className="avatar-light"/></div><h3>{p?.name||"信号未接入"}{p?.id===room.ownId&&<small>你</small>}</h3><p>{p?p.id===room.hostId?"负责喊一声：走！":p.ready?"已确认，可以出发。":"正在检查手电筒…":"邀请一位室友加入"}</p></div>;})}</div><div className="lobby-bottom"><div className="mission-brief"><Icon kind="light" size={26}/><div><strong>任务：启动 3 台发电机，找到出口</strong><p>1–4 人都能开始；倒地的队友可以救援。</p></div></div>{host?<button className="button primary start-button" disabled={busy||!allReady} onClick={()=>void act("start")}>{!allReady?"等待队友准备":"打开那扇门"}<Icon kind="exit"/></button>:<button className={`button ${me?.ready?"secondary":"primary"} start-button`} disabled={busy} onClick={()=>void act("ready",{ready:!me?.ready})}>{me?.ready?"已准备 · 点击取消":"我准备好了"}</button>}</div><button className="text-button leave-lobby" onClick={()=>void act("leave")} disabled={busy}>离开小队</button></section>}
    {playing&&room&&<section className="game-screen"><canvas ref={canvasRef} className="game-canvas" aria-label="后室第一人称探索画面" onPointerDown={e=>{if(pausedRef.current||e.button>0)return;e.currentTarget.setPointerCapture(e.pointerId);lookRef.current={id:e.pointerId,x:e.clientX,y:e.clientY};void audioRef.current?.unlock();}} onPointerMove={e=>{if(lookRef.current?.id!==e.pointerId||pausedRef.current)return;viewRef.current.yaw+=(e.clientX-lookRef.current.x)*.006;viewRef.current.pitch=Math.max(-.55,Math.min(.55,viewRef.current.pitch-(e.clientY-lookRef.current.y)*.004));lookRef.current.x=e.clientX;lookRef.current.y=e.clientY;}} onPointerUp={()=>{lookRef.current=null;}} onPointerCancel={()=>{lookRef.current=null;}} onDoubleClick={()=>{if(!pausedRef.current&&window.matchMedia("(pointer:fine)").matches)void canvasRef.current?.requestPointerLock?.();}} onContextMenu={e=>e.preventDefault()}/><div className="hud-top"><div className="hud-brand"><span className="brand-mark">四</span><div>后室 / 404<small>ROOM {room.code}</small></div></div><div className="objective-meter"><Icon kind="light"/><span>发电机 <b>{room.stats.activated}<i>/ 3</i></b></span><span className="generator-indicators" aria-hidden="true">{[0,1,2].map(i=><i key={i} className={i<room.stats.activated?"on":""}/>)}</span><span className={remaining<60?"countdown urgent":"countdown"}>{minutes}</span></div><div className="hud-tools">{fullScreenAvailable&&<button className="icon-button fullscreen-button" aria-label={fullScreen?"退出全屏":"进入全屏"} onClick={()=>void toggleFullScreen()}><Icon kind="expand"/></button>}<button className="icon-button pause-button" aria-label="暂停操作与菜单" onClick={()=>setPaused(true)}><Icon kind="pause"/></button></div></div><div className="teammates">{room.players.map(p=><div key={p.id} className={`teammate ${p.downed?"downed":""}`}><span className="player-dot" style={{background:COLORS[p.color]}}/><span>{p.name}{p.id===room.ownId?" · 你":""}</span><span className="teammate-status">{p.escaped?"已撤离":p.downed?"待救援":!p.connected?"离线":"▰".repeat(p.hp)+"▱".repeat(3-p.hp)}</span></div>)}</div><div className="crosshair" aria-hidden="true"/>{room.event.text&&room.event.until>now+clockOffsetRef.current&&<div className="world-event" role="status">{room.event.text}</div>}<div className="objective-hint">{room.stats.activated===3?"电力已恢复。寻找绿色出口。":"找到闪烁的发电机，靠近后互动。"}</div>{me?.downed&&<div className="condition-overlay"><Icon kind="heart" size={38}/><h2>别丢下我。</h2><p>你已倒地，等待室友靠近救援。</p></div>}{me?.escaped&&<div className="condition-overlay escaped"><Icon kind="exit" size={38}/><h2>你出来了。</h2><p>还有室友在里面。等他们一起回去。</p></div>}<div className="vitals"><div className="health"><Icon kind="heart" size={18}/><span>{"▰".repeat(me?.hp||0)}<i>{"▱".repeat(3-(me?.hp||0))}</i></span></div><div className="stamina"><span>体力</span><div><i style={{width:`${me?.stamina||0}%`}}/></div></div></div><div className="desktop-controls"><span><kbd>W A S D</kbd> 移动</span><span><kbd>↔</kbd> / 拖动 转向</span><span><kbd>Shift</kbd> 冲刺</span><span>双击画面锁定鼠标</span></div><div className="touch-joystick" role="group" aria-label="移动摇杆" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);joyPointerRef.current=e.pointerId;setJoystick(e);}} onPointerMove={e=>{if(joyPointerRef.current===e.pointerId)setJoystick(e);}} onPointerUp={releaseJoy} onPointerCancel={releaseJoy}><div className="joystick-ring"><span>移动</span></div><div className="joystick-knob" style={{"--joy-x":joyDisplay.x,"--joy-y":joyDisplay.z} as React.CSSProperties}/></div><div className="touch-look-hint"><i/>右侧滑动 · 转动视角<i/></div><div className="game-actions"><button className={`sprint-button ${sprinting?"held":""}`} disabled={!!me?.downed||!!me?.escaped} onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);sprintRef.current=true;setSprinting(true);}} onPointerUp={()=>{sprintRef.current=false;setSprinting(false);}} onPointerCancel={()=>{sprintRef.current=false;setSprinting(false);}} onLostPointerCapture={()=>{sprintRef.current=false;setSprinting(false);}} aria-label="按住冲刺"><Icon kind="run" size={22}/><span>冲刺</span></button><button className={`interact-button ${nearby||nearDowned||nearExit?"nearby":""}`} disabled={busy||!!me?.downed||!!me?.escaped} onClick={()=>void act("interact")}><Icon kind="hand" size={25}/><span>{busy?"连接中":interactText}<small className="desktop-only">E</small></span></button></div>{!rotateDismissed&&!paused&&<div className="rotate-prompt"><Icon kind="rotate" size={30}/><div><strong>横屏，才能看清身后。</strong><p>左手移动，右手转向。横过手机即可。</p></div><button aria-label="继续竖屏游玩" onClick={()=>setRotateDismissed(true)}><Icon kind="close" size={17}/></button></div>}{paused&&<div className="pause-backdrop"><div className="pause-card"><div className="pause-copy"><div className="eyebrow">KEEP THE SIGNAL ALIVE</div><h2>别断开联系。</h2><p>菜单打开时，探索仍在继续。</p><span className="pause-room">房间 {room.code}</span></div><div className="pause-actions"><button className="button primary full" onClick={()=>setPaused(false)}>继续探索</button><button className="button secondary full" onClick={()=>setRules(true)}>查看生存须知</button><button className="button secondary full" onClick={()=>{setSound(s=>!s);void audioRef.current?.unlock();}}>环境音效：{sound?"开":"关"}</button>{fullScreenAvailable&&<button className="button secondary full" onClick={()=>void toggleFullScreen()}>{fullScreen?"退出全屏":"全屏探索"}</button>}<button className="text-button" disabled={busy} onClick={()=>void act("leave")}>退出本次探索</button></div></div></div>}</section>}
    {(room?.phase==="won"||room?.phase==="lost")&&<section className={`ending ${room.phase}`}><div className="ending-symbol"><Icon kind={room.phase==="won"?"exit":"light"} size={58}/></div><div className="eyebrow">{room.phase==="won"?"SIGNAL RESTORED":"SIGNAL LOST"}</div><h1>{room.phase==="won"?"天，快亮了。":"走廊还在那里。"}</h1><p>{room.phase==="won"?"记住这条路。也记住一起出来的人。":"这一次，后室记住了你们的名字。"}</p><div className="ending-stats"><div><strong>{room.stats.activated}<small>/3</small></strong><span>发电机已启动</span></div><div><strong>{room.stats.escaped}<small>/{room.stats.totalPlayers}</small></strong><span>队员成功撤离</span></div></div><div className="ending-team">{room.players.map(p=><span key={p.id} style={{borderColor:COLORS[p.color]}}><i style={{background:COLORS[p.color]}}/>{p.name}<small>{p.escaped?"已撤离":"信号中断"}</small></span>)}</div><div className="ending-buttons">{host?<button className="button primary" disabled={busy} onClick={()=>void act("restart")}>重新集结</button>:<p className="muted">等待队长重新集结。</p>}<button className="button secondary" disabled={busy} onClick={()=>void act("leave")}>返回入口</button></div></section>}
    {error&&<div className={`notice error ${playing?"in-game":""}`} role="alert"><span>{error}</span><button onClick={()=>setError("")} aria-label="关闭提示"><Icon kind="close" size={16}/></button></div>}{notice&&<div className="notice success" role="status">{notice}</div>}{shareUrl&&<div className="share-backdrop"><div className="share-card"><button className="icon-button modal-close" onClick={()=>setShareUrl("")} aria-label="关闭邀请链接"><Icon kind="close"/></button><h2>把信号传给室友</h2><p>复制下面的链接，或告诉室友房间码 {room?.code}。</p><input aria-label="邀请链接" readOnly value={shareUrl} onFocus={e=>e.target.select()}/><button className="button primary full" onClick={()=>setShareUrl("")}>完成</button></div></div>}{rules&&<Rules close={()=>setRules(false)} playing={!!playing}/>} {!room&&<footer className="site-footer"><span>LEVEL 0 / THE DORMITORY</span><span>如果听见有人叫你，先确认是不是室友。</span></footer>}
  </main>;
}
