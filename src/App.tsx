import { useCallback, useEffect, useRef, useState } from "react";
import type { PublicRoom } from "../lib/game";
import { createRenderer } from "../lib/renderer";
import { createHorrorAudio } from "../lib/audio";
import { MovementPrediction, canOccupy } from "../lib/movement";
import MissionHUD from "./MissionHUD";
import "./menu.css";
import RoomComms from "./RoomComms";

type Session = { code: string; token: string };
type View = { x: number; z: number; yaw: number; pitch: number };
const COLORS = ["#f3d16b", "#84c7c1", "#cc9dca", "#ee9a78"];
const SESSION_KEY = "dorm404-session-v2";
function Icon({ kind, size = 20 }: { kind: string; size?: number }) {
  const paths: Record<string, React.ReactNode> = {
    exit: <path d="M10 4H4v16h6M14 8l4 4-4 4M9 12h9" />,
    people: <><circle cx="9" cy="8" r="3" /><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6M17 14a5 5 0 0 1 4 5v1" /></>,
    link: <path d="m10 13 4-4M9 16l-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0M15 8l2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(0 -1) scale(.94)" />,
    flashlight: <><path d="m6 3 12 0-2 6-1 1v10H9V10L8 9Z"/><path d="M8 7h8M11 12h2"/></>,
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
  return <dialog ref={ref} className="rules-dialog" onCancel={close}><button className="icon-button modal-close" onClick={close} aria-label="关闭说明"><Icon kind="close" /></button><div className="eyebrow">SURVIVAL MANUAL / 生存须知</div><h2>记住，别落单。</h2><p className="muted">1–4 人合作 · 一局 10 分钟 · 手机和电脑互通</p><ol className="rule-list"><li><span>01</span><div><strong>让灯重新亮起来</strong><p>找到散落的三枚保险丝，每人一次携带一枚。装入发电机后，按面板上的随机顺序点击三个电路开关；接错会引来异常。</p></div></li><li><span>02</span><div><strong>安静比速度更重要</strong><p>灯光异常、墙后敲击或脚步声出现时，准备找掩体。实体会听冲刺、记住你的位置。听到拐角刮墙和吸气声，立刻换路或后退；冲出后它会短暂停顿。关灯不会让它失明。</p></div></li><li><span>03</span><div><strong>把室友带回去</strong><p>修好三处电路后，再找新出现的门禁卡，去绿色出口撤离。倒地后可以被救援；保险丝会掉在原地，别丢下室友。</p></div></li></ol><div className="control-guide"><div><b>电脑</b><span>WASD 移动 · 方向键转向<br />鼠标转向 · Shift 冲刺 · E 互动<br />Esc 释放鼠标 / 菜单<br />F 手电 · 1 / 2 / 3 操作电路</span></div><div><b>手机</b><span>左侧摇杆移动 · 右侧滑动转向<br />按住冲刺 · 点击互动<br />右上角开关手电 · 点数字修复电路</span></div></div>{playing && <p className="warning-text">说明打开时，小队探索仍在继续。</p>}<button className="button primary full" onClick={close}>记住了，出发</button></dialog>;
}
function SurvivorPortrait({slot,occupied,color}:{slot:number;occupied:boolean;color:string}) {
  const uid=`operator-${slot}`;
  return <svg viewBox="0 0 220 240" fill="none" aria-hidden="true">
    <defs><linearGradient id={`${uid}-suit`} x1="38" y1="113" x2="185" y2="237" gradientUnits="userSpaceOnUse"><stop stopColor="#69705a"/><stop offset=".45" stopColor="#343f32"/><stop offset="1" stopColor="#131e18"/></linearGradient><linearGradient id={`${uid}-hood`} x1="76" y1="35" x2="146" y2="144" gradientUnits="userSpaceOnUse"><stop stopColor="#93957b"/><stop offset=".5" stopColor="#58664c"/><stop offset="1" stopColor="#283629"/></linearGradient><linearGradient id={`${uid}-glass`} x1="78" y1="63" x2="139" y2="112" gradientUnits="userSpaceOnUse"><stop stopColor="#6b7661"/><stop offset=".3" stopColor="#27382e"/><stop offset=".65" stopColor="#0b1714"/><stop offset="1" stopColor="#37483a"/></linearGradient></defs>
    {occupied?<>
      <ellipse cx="110" cy="232" rx="81" ry="9" fill="#000" opacity=".35"/>
      <path d="M69 131 47 143c-11 7-20 25-24 44l-9 53h192l-9-53c-4-20-13-37-24-44l-23-12Z" fill={`url(#${uid}-suit)`} stroke="#73816b" strokeOpacity=".35"/>
      <path d="m48 148-9 45-6 47M171 147l10 45 6 48" stroke="#a8ae88" strokeOpacity=".2"/><path d="m67 136 43 23 43-23-14-19H81Z" fill="#202e23" stroke="#718062" strokeOpacity=".4"/>
      <path d="M66 113V73c0-30 17-47 44-47s44 17 44 47v40l-14 29c-16 12-44 12-60 0Z" fill={`url(#${uid}-hood)`} stroke="#aab394" strokeOpacity=".45"/>
      <path d="M76 60c10-17 52-17 68 0l2 47c-6 15-64 15-72 0Z" fill="#202b22" stroke="#a7ae8a" strokeOpacity=".45"/>
      <path d="M80 65c14-11 44-12 59 0l1 33c-12 13-47 13-61 0Z" fill={`url(#${uid}-glass)`} stroke="#7d8b70" strokeWidth="2"/>
      <path d="m83 66 43-5-40 13M82 80l16-3" stroke="#d9dfb0" strokeOpacity=".42" strokeWidth="2"/><path d="m134 71 3 18" stroke="#d9dfb0" strokeOpacity=".2"/>
      <path d="m100 101 20-1 10 20-12 15h-16l-12-15Z" fill="#1b2820" stroke="#67735c"/>
      <circle cx="88" cy="117" r="11" fill="#2b3829" stroke="#899176"/><circle cx="132" cy="117" r="11" fill="#2b3829" stroke="#899176"/><circle cx="88" cy="117" r="6" fill="#142118"/><circle cx="132" cy="117" r="6" fill="#142118"/><path d="M104 113h12m-13 5h14m-12 5h10" stroke="#64745a" strokeWidth="2"/>
      <path d="m73 143-8 97M148 143l8 97" stroke="#17251d" strokeWidth="13"/><path d="m71 146-7 94M150 146l7 94" stroke="#93a17d" strokeOpacity=".22" strokeWidth="2"/><path d="m110 158-1 82" stroke="#a3ac85" strokeOpacity=".35"/>
      <path d="M81 172h20v31H79Z" fill="#263829" stroke="#82926b" strokeOpacity=".35"/><path d="M120 174h24v29h-24Z" fill="#1c2c21" stroke="#82926b" strokeOpacity=".4"/><path d="M128 175v-13" stroke="#65775b" strokeWidth="3"/><rect x="124" y="179" width="15" height="5" rx="1" fill={color} opacity=".75"/><path d="M124 190h14m-14 5h10" stroke="#75876a" strokeWidth="1.4"/>
      <path d="m47 163 17-5-2 12-17 4Z" fill={color} opacity=".8"/><path d="m157 158 17 5 2 11-17-4Z" fill={color} opacity=".45"/>
      <rect x="82" y="155" width="16" height="5" fill={color} opacity=".8"/><path d="M86 159h9" stroke="#fff" strokeOpacity=".4"/>
      <path d="m54 188-9 31m119-32 10 32M83 213l-4 17m60-17 4 17" stroke="#a7b28b" strokeOpacity=".15"/>
      <path d="M76 45c-8 15-9 33-6 56M142 46c7 18 9 34 8 47" stroke="#e0dcb1" strokeOpacity=".15"/>
    </>:<>
      <path d="M69 131 47 143c-11 7-20 25-24 44l-9 53h192l-9-53c-4-20-13-37-24-44l-23-12M66 113V73c0-30 17-47 44-47s44 17 44 47v40l-14 29c-16 12-44 12-60 0Z" stroke="#8c9a7d" strokeWidth="1" strokeDasharray="4 4"/>
      <path d="M80 65c14-11 44-12 59 0l1 33c-12 13-47 13-61 0Z" stroke="#7f8d70"/><path d="M94 117h32m-16-16v32M69 154l-5 86m83-86 8 86" stroke="#78876c" strokeOpacity=".5"/>
      <path d="M48 48V32h16m92 0h16v16M48 206v16h16m92 0h16v-16" stroke="#8d9a80"/>
    </>}
  </svg>;
}
function MenuBackdrop(){return <div className="menu-backdrop" aria-hidden="true"><img src="/images/backrooms-lobby-v2.webp" alt="" fetchPriority="high"/></div>;}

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
  const [mouseLocked,setMouseLocked]=useState(false);
  const lookIntentRef=useRef<"none"|"starting"|"playing">("none");
  const lookAttemptRef=useRef(0),lookPendingRef=useRef(false);
  const [lookMessage,setLookMessage]=useState("点击画面，鼠标自由转向 · Esc 打开菜单");
  const [flashlight, setFlashlight] = useState(true);
  const [reduceScares, setReduceScares] = useState(false);
  const flashlightRef = useRef(true); const reduceScaresRef = useRef(false);
  flashlightRef.current = flashlight; reduceScaresRef.current = reduceScares;
  const canvasRef = useRef<HTMLCanvasElement>(null); const roomRef = useRef<PublicRoom | null>(null); const sessionRef = useRef<Session | null>(null);
  const viewRef = useRef<View>({ x: 1.5, z: 1.5, yaw: 0, pitch: 0 }); const initializedRef = useRef("");
  const keysRef = useRef(new Set<string>()); const joyRef = useRef({ x: 0, z: 0 }); const joyPointerRef = useRef<number | null>(null);
  const sprintRef = useRef(false); const pausedRef = useRef(false); const seqRef = useRef(0); const clockOffsetRef = useRef(0);
  const latestServerRef = useRef(0); const inflightRef = useRef(false); const commandRef = useRef(false); const generationRef = useRef(0);
  const lookRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const audioRef = useRef<ReturnType<typeof createHorrorAudio> | null>(null);
  const predictionRef = useRef(new MovementPrediction());
  const visualOffsetRef = useRef({ x: 0, z: 0 });
  const inputFlightRef = useRef<Promise<void> | null>(null);
  const resyncRequiredRef = useRef(false);
  const predictedStaminaRef = useRef(100); const lastLocalSprintRef = useRef(0);
  const lastSignalRef = useRef(0);
  const errorUntilRef = useRef(0);
  const actionRef = useRef<(action: string, extra?: Record<string, unknown>) => Promise<void>>(async () => {});

  const clearControls = useCallback(() => { keysRef.current.clear(); joyRef.current = { x: 0, z: 0 }; joyPointerRef.current = null; sprintRef.current = false; lookRef.current = null; setJoyDisplay({ x: 0, z: 0 });setSprinting(false); }, []);
  const applyRoom = useCallback((incoming: PublicRoom) => {
    if (incoming.serverNow < latestServerRef.current) return;
    latestServerRef.current = incoming.serverNow; clockOffsetRef.current = incoming.serverNow - Date.now(); lastSignalRef.current = Date.now();
    const me = incoming.players.find(p => p.id === incoming.ownId); const initKey = `${incoming.code}:${incoming.phase}:${incoming.deadline}`;
    if (me) {
      const prediction = predictionRef.current;
      if (initializedRef.current !== initKey) {
        viewRef.current = {x:me.x,z:me.z,yaw:me.yaw,pitch:0};
        prediction.reset(me, me.seq); visualOffsetRef.current = {x:0,z:0}; seqRef.current = me.seq;
      } else if (me.downed || me.escaped) {
        prediction.reset(me, me.seq); viewRef.current.x=me.x; viewRef.current.z=me.z; visualOffsetRef.current={x:0,z:0};
      } else {
        const previous = {x:viewRef.current.x+visualOffsetRef.current.x,z:viewRef.current.z+visualOffsetRef.current.z};
        if (prediction.acknowledge(me, me.seq, incoming.world.grid)) {
          const target = prediction.position;
          const offset = {x:previous.x-target.x,z:previous.z-target.z};
          visualOffsetRef.current = Math.hypot(offset.x,offset.z)<.65 ? offset : {x:0,z:0};
          viewRef.current.x=target.x; viewRef.current.z=target.z;
        }
      }
      seqRef.current=Math.max(seqRef.current,me.seq);
      predictedStaminaRef.current=Math.max(0,me.stamina-prediction.pendingSprintCost());
    }
    initializedRef.current = initKey; roomRef.current = incoming; setRoom(incoming); if(Date.now()>errorUntilRef.current)setError("");
  }, []);
  const saveSession = useCallback((value: Session | null) => { generationRef.current++; sessionRef.current = value; setSession(value); latestServerRef.current = 0; initializedRef.current = ""; seqRef.current = 0; predictionRef.current.reset({x:0,z:0});visualOffsetRef.current={x:0,z:0};resyncRequiredRef.current=false;inputFlightRef.current=null; try { if (value) sessionStorage.setItem(SESSION_KEY, JSON.stringify(value)); else sessionStorage.removeItem(SESSION_KEY); } catch {} }, []);
  useEffect(() => {
    const roomCode = new URLSearchParams(window.location.search).get("room")?.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
    try { setName(localStorage.getItem("dorm404-name") || ""); const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null"); if (saved?.code && saved?.token && (!roomCode || saved.code === roomCode)) saveSession(saved); } catch {}
    if (roomCode) { setCode(roomCode); setMode("join"); } setReady(true);setFullScreenAvailable(typeof document.documentElement.requestFullscreen==="function");
    audioRef.current = createHorrorAudio(); return () => { audioRef.current?.destroy(); };
  }, [saveSession]);
  useEffect(()=>{const onFullScreen=()=>{setFullScreen(!!document.fullscreenElement);clearControls();};document.addEventListener("fullscreenchange",onFullScreen);return()=>document.removeEventListener("fullscreenchange",onFullScreen);},[clearControls]);
  useEffect(()=>{document.body.classList.toggle("in-play",room?.phase==="playing");return()=>document.body.classList.remove("in-play");},[room?.phase]);
  useEffect(()=>{if(room?.phase!=="playing")window.scrollTo(0,0);},[room?.phase]);
  useEffect(() => { audioRef.current?.setEnabled(sound); }, [sound]);
  const releaseLook=useCallback(()=>{
    lookIntentRef.current="none";lookAttemptRef.current++;document.exitPointerLock?.();
  },[]);
  const lockLook = useCallback((intent:"starting"|"playing"="playing") => {
    if(!window.matchMedia("(pointer:fine)").matches||document.pointerLockElement||lookPendingRef.current)return;
    const target=document.documentElement;
    if(typeof target.requestPointerLock!=="function")return;
    lookIntentRef.current=intent;const attempt=++lookAttemptRef.current;lookPendingRef.current=true;
    const failed=()=>{if(attempt===lookAttemptRef.current)lookIntentRef.current="none";lookPendingRef.current=false;setLookMessage("点击画面重试鼠标转向 · 也可拖动或用方向键");};
    try { const result=target.requestPointerLock(); if(result)void result.then(()=>{
      lookPendingRef.current=false;
      if(attempt!==lookAttemptRef.current||lookIntentRef.current==="none"||document.hidden)document.exitPointerLock?.();
    },failed); } catch { failed(); }
  },[]);
  useEffect(()=>{
    let hadLock=!!document.pointerLockElement;
    const changed=()=>{
      const locked=!!document.pointerLockElement;lookPendingRef.current=false;lookRef.current=null;
      const intent=lookIntentRef.current,phase=roomRef.current?.phase;
      const allowed=!document.hidden&&((intent==="starting"&&(phase==="lobby"||phase==="playing"))||(intent==="playing"&&phase==="playing"&&!pausedRef.current));
      if(locked&&!allowed){setMouseLocked(false);hadLock=false;releaseLook();return;}
      setMouseLocked(locked);
      if(locked){setLookMessage("点击画面，鼠标自由转向 · Esc 打开菜单");(document.activeElement as HTMLElement|null)?.blur?.();}
      if(hadLock&&!locked){lookIntentRef.current="none";lookAttemptRef.current++;if(phase==="playing"){clearControls();setPaused(true);}}
      hadLock=locked;
    };
    const failed=()=>{lookPendingRef.current=false;setLookMessage("点击画面重试鼠标转向 · 也可拖动或用方向键");};
    document.addEventListener("pointerlockchange",changed);document.addEventListener("pointerlockerror",failed);
    return()=>{document.removeEventListener("pointerlockchange",changed);document.removeEventListener("pointerlockerror",failed);releaseLook();};
  },[clearControls,releaseLook]);
  useEffect(()=>{if(room?.phase!=="playing")releaseLook();else if(lookIntentRef.current==="starting")lookIntentRef.current="playing";},[room?.phase,releaseLook]);
  const request = useCallback(async (body?: Record<string, unknown>, current?: Session | null) => {
    const s = current === undefined ? sessionRef.current : current;
    const requestedGeneration=generationRef.current;
    const url = body ? "/api/game" : `/api/game?code=${encodeURIComponent(s?.code || "")}&token=${encodeURIComponent(s?.token || "")}`;
    const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),8000);
    try {
      const response = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...s, ...body }), cache: "no-store",signal:controller.signal } : { cache: "no-store",signal:controller.signal });
      let data: {room:PublicRoom|null;token?:string;error?:string}; try { data = await response.json() as typeof data; } catch { throw new Error("连接暂时中断，正在重试。"); }
      if (!response.ok) { if ((!body||body.action==="input") && [401,403,404,410].includes(response.status) && requestedGeneration===generationRef.current && s?.token===sessionRef.current?.token) { saveSession(null); setRoom(null); roomRef.current = null; } throw new Error(data.error || "信号不稳定，请稍后再试。"); }
      return data;
    } catch(e){if(e instanceof Error&&e.name==="AbortError")throw new Error("信号超时，正在重新连接。请稍等。");throw e;} finally{clearTimeout(timeout);}
  }, [saveSession]);
  const syncMovement = useCallback(async (current: Session | null = sessionRef.current) => {
    while (inputFlightRef.current) await inputFlightRef.current.catch(() => {});
    if (!current || current.token !== sessionRef.current?.token) return;
    const generation = generationRef.current;
    const task = (async () => {
      if (resyncRequiredRef.current) {
        const recovered = await request(undefined, current);
        if (generation !== generationRef.current) return;
        if (recovered.room) applyRoom(recovered.room);
        resyncRequiredRef.current = false;
      }
      const live = roomRef.current, own = live?.players.find(p => p.id === live.ownId);
      if (!live || live.phase !== "playing" || !own || own.downed || own.escaped) return;
      const input = {...predictionRef.current.packet(++seqRef.current, live.world.grid), yaw:viewRef.current.yaw};
      const data = await request({action:"input",input},current);
      if (generation === generationRef.current && data.room) applyRoom(data.room);
    })();
    inputFlightRef.current=task;
    try { await task; } catch(error) { resyncRequiredRef.current=true; throw error; }
    finally { if(inputFlightRef.current===task)inputFlightRef.current=null; }
  }, [request, applyRoom]);
  const act = useCallback(async (action: string, extra: Record<string, unknown> = {}) => {
    if (commandRef.current) return;
    if (action === "create" || action === "join") { if (!name.trim()) { setError("先留个称呼，方便室友找到你。"); return; } if (action === "join" && code.length !== 6) { setError("请输入 6 位房间码。"); return; } }
    if(action==="start"){pausedRef.current=false;lockLook("starting");}
    void audioRef.current?.unlock(); commandRef.current = true; setBusy(true); setError("");
    try {
      if ((action === "interact" || action === "repair") && roomRef.current?.phase === "playing") await syncMovement();
      const result = await request({ action, ...((action === "create" || action === "join") ? { name: name.trim(), code: action === "join" ? code : undefined } : {}), ...extra });
      if (result.token && result.room) { saveSession({ code: result.room.code, token: result.token }); try { localStorage.setItem("dorm404-name", name.trim()); } catch {} }
      if (action === "leave") { releaseLook(); saveSession(null); setRoom(null); roomRef.current = null; clearControls(); setPaused(false); }
      else if (result.room) { applyRoom(result.room); if (action === "start" || action === "restart") setPaused(false); }
    } catch (e) { if(action==="start")releaseLook(); errorUntilRef.current=Date.now()+4500;setError(e instanceof Error ? e.message : "连接失败，请再试一次。"); } finally { setBusy(false); commandRef.current = false; }
  }, [name, code, request, applyRoom, saveSession, clearControls, syncMovement, lockLook, releaseLook]);
  actionRef.current = act;
  useEffect(() => {
    if (!session) return; let disposed = false; let timer: ReturnType<typeof setTimeout>; const generation = generationRef.current;
    const poll = async () => {
      if (disposed) return; if (inflightRef.current || commandRef.current) { timer = setTimeout(poll, 100); return; } inflightRef.current = true;
      const began = performance.now();
      try {
        const own = roomRef.current?.players.find(p => p.id === roomRef.current?.ownId);
        if (roomRef.current?.phase === "playing" && own && !own.downed && !own.escaped) await syncMovement(session);
        else { const data=await request(undefined,session); if(!disposed&&generation===generationRef.current&&data.room)applyRoom(data.room); }
      } catch (e) { if (!disposed) setError(e instanceof Error ? e.message : "信号中断，正在重新连接。"); }
      finally { inflightRef.current = false; if (!disposed) timer = setTimeout(poll, roomRef.current?.phase === "playing" ? Math.max(35,200-(performance.now()-began)) : 1100); }
    }; void poll(); return () => { disposed = true; clearTimeout(timer); };
  }, [session, request, applyRoom, syncMovement]);
  useEffect(() => { pausedRef.current = paused || rules; if (paused || rules) { clearControls(); releaseLook(); } }, [paused, rules, clearControls,releaseLook]);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(id); }, []);
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (roomRef.current?.phase === "playing" || lookIntentRef.current === "starting")) {
        if(roomRef.current?.phase === "playing"){pausedRef.current=true;setPaused(true);}
        clearControls();releaseLook();return;
      }
      if (roomRef.current?.phase !== "playing" || /INPUT|TEXTAREA/.test((e.target as HTMLElement)?.tagName || "") || (e.target as HTMLElement)?.isContentEditable) return;
      if (pausedRef.current) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key; if (["w","a","s","d","ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Shift","e","f","1","2","3"," "].includes(key)) e.preventDefault(); keysRef.current.add(key); if (key === "e" && !e.repeat) void actionRef.current("interact"); if(key === "f" && !e.repeat)setFlashlight(v=>!v); if(["1","2","3"].includes(key)&&!e.repeat)void actionRef.current("repair",{choice:Number(key)-1});
    };
    const keyup = (e: KeyboardEvent) => { keysRef.current.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key); };
    const visibility = () => { if (document.hidden) {clearControls();releaseLook();} };
    window.addEventListener("keydown", keydown); window.addEventListener("keyup", keyup); window.addEventListener("blur", clearControls); document.addEventListener("visibilitychange", visibility);
    return () => { window.removeEventListener("keydown", keydown); window.removeEventListener("keyup", keyup); window.removeEventListener("blur", clearControls); document.removeEventListener("visibilitychange", visibility); };
  }, [clearControls,releaseLook]);
  useEffect(() => {
    if (room?.phase !== "playing" || !canvasRef.current) { audioRef.current?.update({ playing:false,moving:false,sprinting:false,danger:0,hp:3 }); return; }
    const canvas = canvasRef.current; const renderer = createRenderer(canvas); let frame = 0; let previous = performance.now();
    const draw = (t: number) => {
      const dt = Math.min((t - previous) / 1000, .045); previous = t; const current = roomRef.current; const own = current?.players.find(p => p.id === current.ownId); let moving = false;
      if (current && own) {
        const view = viewRef.current;
        if (!pausedRef.current && !own.downed && !own.escaped && !document.hidden && Date.now()-lastSignalRef.current<2200) {
          const keys = keysRef.current; view.yaw += ((keys.has("ArrowRight") ? 1 : 0) - (keys.has("ArrowLeft") ? 1 : 0)) * dt * 1.8;
          let forward = (keys.has("w") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("s") || keys.has("ArrowDown") ? 1 : 0) - joyRef.current.z;
          let strafe = (keys.has("d") ? 1 : 0) - (keys.has("a") ? 1 : 0) + joyRef.current.x; const length = Math.hypot(forward, strafe); if (length > 1) { forward /= length; strafe /= length; }
          const running=(sprintRef.current || keys.has("Shift")) && predictedStaminaRef.current>5;
          const speed = running ? 3.4 : 2.1;
          const dx = (Math.cos(view.yaw) * forward - Math.sin(view.yaw) * strafe) * speed * dt; const dz = (Math.sin(view.yaw) * forward + Math.cos(view.yaw) * strafe) * speed * dt;
          const before={x:view.x,z:view.z}; const predicted=predictionRef.current.move(current.world.grid,dx,dz,running);
          view.x=predicted.x;view.z=predicted.z;moving=Math.hypot(view.x-before.x,view.z-before.z)>.0001;
          if(running&&moving){predictedStaminaRef.current=Math.max(0,predictedStaminaRef.current-dt*22);lastLocalSprintRef.current=t;}
          else if(t-lastLocalSprintRef.current>700)predictedStaminaRef.current=Math.min(100,predictedStaminaRef.current+dt*16);
        }
        const offset=visualOffsetRef.current;offset.x*=Math.exp(-dt*14);offset.z*=Math.exp(-dt*14);
        if(!canOccupy(current.world.grid,view.x+offset.x,view.z+offset.z)){offset.x=0;offset.z=0;}
        renderer.render({ room: current, player: {...view,x:view.x+offset.x,z:view.z+offset.z,flashlight:flashlightRef.current,reduceScares:reduceScaresRef.current}, time: t, moving });
        const entity = current.world.enemies.find(e=>e.active&&e.mode!=="dormant");
        const distance = entity ? Math.hypot(entity.x-view.x,entity.z-view.z) : 99;
        let visible = !!entity;
        if(entity){
          const samples=Math.max(1,Math.ceil(distance*6));
          for(let i=1;i<=samples;i++){
            const x=view.x+(entity.x-view.x)*i/samples,z=view.z+(entity.z-view.z)*i/samples;
            if(current.world.grid[Math.floor(z)]?.[Math.floor(x)]!=="."){visible=false;break;}
          }
        }
        const pursuit = entity?.mode==="hunt" ? Math.max(0,1-distance/9)*(visible?1:.38) : 0;
        const enemyPan = entity ? Math.max(-1,Math.min(1,(-(entity.x-view.x)*Math.sin(view.yaw)+(entity.z-view.z)*Math.cos(view.yaw))/Math.max(.5,distance))) : 0;
        audioRef.current?.update({playing:!document.hidden,moving,sprinting:sprintRef.current||keysRef.current.has("Shift"),danger:Math.max(0,1-distance/7),hp:own.hp,directorStage:current.director.stage,eventId:current.director.eventId,eventKind:current.director.eventKind,scareId:own.scareId,pursuit,enemyPan,ambushCueId:entity?.cueId??0,ambushPhase:distance<11?entity?.motion:undefined});
      } frame = requestAnimationFrame(draw);
    }; frame = requestAnimationFrame(draw);
    const mousemove = (e: MouseEvent) => { if (!!document.pointerLockElement && !pausedRef.current) {viewRef.current.yaw += e.movementX * .003;viewRef.current.pitch=Math.max(-.55,Math.min(.55,viewRef.current.pitch-e.movementY*.003));} };
    const resize = () => {renderer.resize();clearControls();}; window.addEventListener("mousemove", mousemove); window.addEventListener("resize", resize);window.visualViewport?.addEventListener("resize",resize);
    return () => { cancelAnimationFrame(frame); renderer.destroy(); window.removeEventListener("mousemove", mousemove); window.removeEventListener("resize", resize);window.visualViewport?.removeEventListener("resize",resize); if (document.pointerLockElement) releaseLook(); };
  }, [room?.phase,releaseLook]);
  const share = async () => { if (!room) return; const url = `${window.location.origin}/?room=${room.code}`; try { await navigator.clipboard.writeText(url); setNotice("邀请链接已复制，发给室友就能加入。"); setTimeout(() => setNotice(""), 3500); } catch { setShareUrl(url); } };
  const toggleFullScreen=async()=>{clearControls();try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{setNotice("当前浏览器暂不支持全屏，可以直接横屏游玩。");setTimeout(()=>setNotice(""),4000);}};
  const setJoystick = (e: React.PointerEvent<HTMLDivElement>) => { const rect = e.currentTarget.getBoundingClientRect();const radius=rect.width*.31; let x = (e.clientX - rect.left - rect.width / 2) / radius; let z = (e.clientY - rect.top - rect.height / 2) / radius; const d = Math.hypot(x,z); if (d>1) {x/=d;z/=d;}if(d<.1){x=0;z=0;}joyRef.current={x,z};setJoyDisplay({x,z}); };
  const releaseJoy = () => { joyPointerRef.current=null;joyRef.current={x:0,z:0};setJoyDisplay({x:0,z:0}); };
  const me = room?.players.find(p => p.id === room.ownId); const host = !!room && room.hostId === room.ownId; const playing = room?.phase === "playing";
  const remaining = room ? Math.min(600,Math.max(0,Math.ceil((room.deadline-now-clockOffsetRef.current)/1000))) : 0;
  const minutes = `${Math.floor(remaining/60).toString().padStart(2,"0")}:${(remaining%60).toString().padStart(2,"0")}`;
  const allReady = room?.players.every(p => p.id === room.hostId || p.ready);
  const reachable=(x:number,z:number)=>{if(!room)return false;const view=viewRef.current;const distance=Math.hypot(x-view.x,z-view.z);if(distance>=1.3)return false;const steps=Math.max(1,Math.ceil(distance*8));for(let i=1;i<=steps;i++){const gx=Math.floor(view.x+(x-view.x)*i/steps);const gz=Math.floor(view.z+(z-view.z)*i/steps);if(room.world.grid[gz]?.[gx]!==".")return false;}return true;};
  const nearby = room?.world.generators.find(g => !g.active && reachable(g.x,g.z));
  const nearDowned = room?.players.find(p=>p.id!==me?.id&&p.downed&&reachable(p.x,p.z));
  const nearExit = room && reachable(room.world.exit.x,room.world.exit.z);
  const nearFuse = room?.world.fuses.find(f=>!f.used&&!f.takenBy&&reachable(f.x,f.z));
  const nearKey = !!room?.world.keycard?.available && reachable(room.world.keycard.x,room.world.keycard.z);
  const interactText = nearDowned ? `救援 ${nearDowned.name}` : nearFuse&&!me?.carrying ? "拾取保险丝" : nearby ? nearby.fuseInserted ? "查看电路" : me?.carrying ? "装入保险丝" : "需要保险丝" : nearFuse ? me?.carrying ? "已携带保险丝" : "拾取保险丝" : nearKey ? "拿门禁卡" : nearExit ? room?.world.keycard?.collected ? "离开后室" : "出口未解锁" : "互动 / 救援";

  return <main className={playing ? "app playing" : `app menu-view ${!room ? "menu-home" : room.phase === "lobby" ? "menu-lobby" : "menu-ending"}`}>
    {!playing && <><MenuBackdrop/><header className="menu-header"><a className="menu-brand" href="/" aria-label="后室首页"><span className="menu-brand-mark">368</span><span className="menu-brand-name">后室 / 368 寝室<small>THE DORMITORY</small></span></a><div className="menu-header-right"><span className="menu-header-caption">COOPERATIVE HORROR EXPERIENCE</span><button className="menu-help" onClick={()=>setRules(true)}><Icon kind="help"/><span>生存须知</span></button></div></header></>}
    {!room && <section className="home-stage"><div className="home-story"><div className="home-kicker">LEVEL 0 / 熟悉的地方，陌生的出口</div><h1 className="home-title">后室<span><b>368</b>寝室</span></h1><div className="home-line"/><p className="home-intro">门外，不再是熟悉的走廊。<br/><strong>叫醒你的室友，一起找到出口。</strong></p><div className="home-specs"><span><Icon kind="people"/>1–4 人在线合作</span><span>电脑 / 手机互通</span><span>10 分钟逃生</span></div></div><aside className="access-console"><div className="console-caption"><span>小队终端 / SQUAD ACCESS</span><span>368</span></div><h2>别一个人进去。</h2><p className="console-description">留下呼号，和室友在门口集合。</p><div className="access-tabs" role="tablist" aria-label="进入方式"><button role="tab" aria-selected={mode==="create"} className={mode==="create"?"active":""} onClick={()=>setMode("create")}>建立小队</button><button role="tab" aria-selected={mode==="join"} className={mode==="join"?"active":""} onClick={()=>setMode("join")}>加入小队</button></div><form className="access-form" onSubmit={e=>{e.preventDefault();void act(mode);}}><label htmlFor="nickname">你的呼号<small>CALLSIGN</small></label><input id="nickname" autoComplete="nickname" placeholder="室友平时怎么叫你" maxLength={12} value={name} onChange={e=>setName(e.target.value)}/>{mode==="join"&&<><label htmlFor="room-code">6 位房间码<small>ROOM CODE</small></label><input id="room-code" className="code-input" autoCapitalize="characters" autoComplete="off" placeholder="例如 ABCD23" maxLength={6} value={code} onChange={e=>setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,""))}/></>}<button className="button primary full" disabled={busy||!ready||!!session} type="submit">{busy||session?"正在连接房间…":mode==="create"?"建立探索小队":"加入探索小队"}<Icon kind="exit"/></button></form><div className="console-footnote"><Icon kind="link"/><p><strong>不同网络，也能在这里相遇。</strong><br/>创建房间后，把邀请链接发给室友。</p></div></aside></section>}
    {room?.phase==="lobby"&&<section className="assembly-stage"><div className="assembly-heading"><div><div className="assembly-eyebrow">EXPLORATION TEAM / 探索准备</div><h1>在这里，集合。</h1><p>等每个人都准备好，再由房主打开那扇门。</p></div><div className="invite-terminal"><label>房间码 / ROOM CODE</label><strong>{room.code}</strong><button className="button secondary" onClick={share}><Icon kind="link"/>复制邀请</button></div></div><div className="roster-heading"><h2>小队名单</h2><div className="roster-counts"><span><b>{room.players.length} / 4</b> 已加入</span><span><b>{room.players.filter(p=>p.id===room.hostId||p.ready).length} / {room.players.length}</b> 已准备</span></div></div><div className="operator-grid">{Array.from({length:4},(_,i)=>{const p=room.players[i];const leader=p?.id===room.hostId;const prepared=!!p&&(leader||p.ready);const color=COLORS[p?.color??i];return <article className={`operator-card ${p?"is-occupied":"is-empty"} ${p?.id===room.ownId?"is-self":""}`} key={p?.id||i} style={{"--operator-color":color} as React.CSSProperties}><div className="operator-top"><span className="operator-id">OPERATOR <b>0{i+1}</b></span><span className={`operator-role ${leader?"leader":""}`}>{p?leader?"房主":"队员":"空位"}</span></div><div className="operator-portrait"><SurvivorPortrait slot={i} occupied={!!p} color={color}/></div><div className="operator-info"><div className="operator-name"><h3>{p?.name||"等待室友"}</h3>{p?.id===room.ownId&&<small>你</small>}</div><p className={`operator-status ${p&&!p.connected?"offline":prepared?"ready":""}`}><i/>{p?!p.connected?"暂时离线":leader?"房主就绪":p.ready?"已准备":"等待准备":"分享房间码，邀请加入"}</p></div></article>;})}</div><div className="assembly-bottom"><div className="mission-summary"><span className="mission-emblem"><Icon kind="light" size={25}/></span><div><div className="mission-overline">MISSION BRIEF / 任务简报</div><h2>找保险丝，修电路，拿门禁卡。</h2><p>10 分钟，三段任务。异常事件随机出现，留一人放哨。</p></div></div><div className="assembly-action">{host?<button className="button primary" disabled={busy||!allReady} onClick={()=>void act("start")}>{busy?"正在开启…":!allReady?"等待队友准备":"打开那扇门"}<Icon kind="exit"/></button>:<button className={`button ${me?.ready?"secondary":"primary"}`} disabled={busy} onClick={()=>void act("ready",{ready:!me?.ready})}>{me?.ready?"已准备 · 点击取消":"我准备好了"}{!me?.ready&&<Icon kind="exit"/>}</button>}<p>{host?room.players.length===1?"可以单人开始，也可以等待室友加入。":allReady?"所有队员已就绪，随时可以开始。":"等待所有队员确认准备。":me?.ready?"已准备，等待房主开始探索。":"确认准备后，房主即可开始探索。"}</p></div></div><div className="assembly-lower"><button className="assembly-leave" onClick={()=>void act("leave")} disabled={busy}><Icon kind="exit"/>离开小队</button><span>LEVEL 0 / THE DORMITORY</span></div></section>}
    {playing&&room&&<section className="game-screen"><canvas ref={canvasRef} className="game-canvas" aria-label="后室第一人称探索画面" onPointerDown={e=>{if(pausedRef.current||e.button>0)return;if(e.pointerType==="mouse")lockLook();if(!document.pointerLockElement)e.currentTarget.setPointerCapture(e.pointerId);lookRef.current={id:e.pointerId,x:e.clientX,y:e.clientY};void audioRef.current?.unlock();}} onPointerMove={e=>{if(document.pointerLockElement||lookRef.current?.id!==e.pointerId||pausedRef.current)return;viewRef.current.yaw+=(e.clientX-lookRef.current.x)*.006;viewRef.current.pitch=Math.max(-.55,Math.min(.55,viewRef.current.pitch-(e.clientY-lookRef.current.y)*.004));lookRef.current.x=e.clientX;lookRef.current.y=e.clientY;}} onPointerUp={()=>{lookRef.current=null;}} onPointerCancel={()=>{lookRef.current=null;}} onDoubleClick={()=>{if(!pausedRef.current)lockLook();}} onContextMenu={e=>e.preventDefault()}/><div className="hud-top"><div className="hud-brand"><span className="brand-mark" style={{fontSize:10,letterSpacing:"-.06em"}}>368</span><div>后室 / 368<small>ROOM {room.code}</small></div></div><div className="objective-meter"><Icon kind="light"/><span>电路 <b>{room.stats.activated}<i>/ 3</i></b></span><span className="generator-indicators" aria-hidden="true">{[0,1,2].map(i=><i key={i} className={i<room.stats.activated?"on":""}/>)}</span><span className={remaining<60?"countdown urgent":"countdown"}>{minutes}</span></div><div className="hud-tools"><button className={`icon-button flashlight-button ${flashlight?"on":""}`} aria-label={flashlight?"关闭手电筒":"打开手电筒"} aria-pressed={flashlight} onClick={()=>setFlashlight(v=>!v)} title="F · 手电筒"><Icon kind="flashlight"/></button>{fullScreenAvailable&&<button className="icon-button fullscreen-button" aria-label={fullScreen?"退出全屏":"进入全屏"} onClick={()=>void toggleFullScreen()}><Icon kind="expand"/></button>}<button className="icon-button pause-button" aria-label="暂停操作与菜单" onClick={()=>{pausedRef.current=true;releaseLook();setPaused(true);}}><Icon kind="pause"/></button></div></div><div className="teammates">{room.players.map(p=><div key={p.id} className={`teammate ${p.downed?"downed":""}`}><span className="player-dot" style={{background:COLORS[p.color]}}/><span>{p.name}{p.id===room.ownId?" · 你":""}{p.carrying?" ▣":""}</span><span className="teammate-status">{p.escaped?"已撤离":p.downed?"待救援":!p.connected?"离线":"▰".repeat(p.hp)+"▱".repeat(3-p.hp)}</span></div>)}</div><div className="crosshair" aria-hidden="true"/>{!mouseLocked&&!paused&&!rules&&<button className="mouse-look-prompt" onClick={()=>lockLook()}>{lookMessage}</button>}{room.event.text&&room.event.until>now+clockOffsetRef.current&&<div className="world-event" role="status">{room.event.text}</div>}{me&&<MissionHUD room={room} me={me} nearbyGenerator={nearby} busy={busy} paused={paused||rules} onRepair={choice=>void act("repair",{choice})}/>}{me?.downed&&<div className="condition-overlay"><Icon kind="heart" size={38}/><h2>别丢下我。</h2><p>你已倒地，等待室友靠近救援。</p></div>}{me?.escaped&&<div className="condition-overlay escaped"><Icon kind="exit" size={38}/><h2>你出来了。</h2><p>还有室友在里面。等他们一起回去。</p></div>}<div className="vitals"><div className="health"><Icon kind="heart" size={18}/><span>{"▰".repeat(me?.hp||0)}<i>{"▱".repeat(3-(me?.hp||0))}</i></span></div><div className="stamina"><span>体力</span><div><i style={{width:`${me?.stamina||0}%`}}/></div></div></div><div className="desktop-controls"><span><kbd>W A S D</kbd> 移动</span><span><kbd>鼠标</kbd> 转向 · Esc 菜单</span><span><kbd>Shift</kbd> 冲刺</span><span><kbd>F</kbd> 手电 · 1/2/3 电路</span></div><div className="touch-joystick" role="group" aria-label="移动摇杆" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);joyPointerRef.current=e.pointerId;setJoystick(e);}} onPointerMove={e=>{if(joyPointerRef.current===e.pointerId)setJoystick(e);}} onPointerUp={releaseJoy} onPointerCancel={releaseJoy}><div className="joystick-ring"><span>移动</span></div><div className="joystick-knob" style={{"--joy-x":joyDisplay.x,"--joy-y":joyDisplay.z} as React.CSSProperties}/></div><div className="touch-look-hint"><i/>右侧滑动 · 转动视角<i/></div><div className="game-actions"><button className={`sprint-button ${sprinting?"held":""}`} disabled={!!me?.downed||!!me?.escaped} onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);sprintRef.current=true;setSprinting(true);}} onPointerUp={()=>{sprintRef.current=false;setSprinting(false);}} onPointerCancel={()=>{sprintRef.current=false;setSprinting(false);}} onLostPointerCapture={()=>{sprintRef.current=false;setSprinting(false);}} aria-label="按住冲刺"><Icon kind="run" size={22}/><span>冲刺</span></button><button className={`interact-button ${nearby||nearDowned||nearExit||nearFuse||nearKey?"nearby":""}`} disabled={busy||!!me?.downed||!!me?.escaped} onClick={()=>void act("interact")}><Icon kind="hand" size={25}/><span>{busy?"连接中":interactText}<small className="desktop-only">E</small></span></button></div>{!rotateDismissed&&!paused&&<div className="rotate-prompt"><Icon kind="rotate" size={30}/><div><strong>横屏，才能看清身后。</strong><p>左手移动，右手转向。横过手机即可。</p></div><button aria-label="继续竖屏游玩" onClick={()=>setRotateDismissed(true)}><Icon kind="close" size={17}/></button></div>}{paused&&<div className="pause-backdrop"><div className="pause-card"><div className="pause-copy"><div className="eyebrow">KEEP THE SIGNAL ALIVE</div><h2>别断开联系。</h2><p>菜单打开时，探索仍在继续。</p><span className="pause-room">房间 {room.code}</span></div><div className="pause-actions"><button className="button primary full" onClick={()=>{pausedRef.current=false;setPaused(false);lockLook();}}>继续探索</button><button className="button secondary full" onClick={()=>setRules(true)}>查看生存须知</button><button className="button secondary full" onClick={()=>{setSound(s=>!s);void audioRef.current?.unlock();}}>环境音效：{sound?"开":"关"}</button><button className="button secondary full" onClick={()=>setReduceScares(v=>!v)}>突脸惊吓：{reduceScares?"关闭":"开启"}</button>{fullScreenAvailable&&<button className="button secondary full" onClick={()=>void toggleFullScreen()}>{fullScreen?"退出全屏":"全屏探索"}</button>}<button className="text-button" disabled={busy} onClick={()=>void act("leave")}>退出本次探索</button></div></div></div>}</section>}
    {(room?.phase==="won"||room?.phase==="lost")&&<section className={`ending ${room.phase}`}><div className="ending-symbol"><Icon kind={room.phase==="won"?"exit":"light"} size={58}/></div><div className="eyebrow">{room.phase==="won"?"SIGNAL RESTORED":"SIGNAL LOST"}</div><h1>{room.phase==="won"?"天，快亮了。":"走廊还在那里。"}</h1><p>{room.phase==="won"?"记住这条路。也记住一起出来的人。":"这一次，后室记住了你们的名字。"}</p><div className="ending-stats"><div><strong>{room.stats.activated}<small>/3</small></strong><span>发电机已启动</span></div><div><strong>{room.stats.escaped}<small>/{room.stats.totalPlayers}</small></strong><span>队员成功撤离</span></div></div><div className="ending-team">{room.players.map(p=><span key={p.id} style={{borderColor:COLORS[p.color]}}><i style={{background:COLORS[p.color]}}/>{p.name}<small>{p.escaped?"已撤离":"信号中断"}</small></span>)}</div><div className="ending-buttons">{host?<button className="button primary" disabled={busy} onClick={()=>void act("restart")}>重新集结</button>:<p className="muted">等待队长重新集结。</p>}<button className="button secondary" disabled={busy} onClick={()=>void act("leave")}>返回入口</button></div></section>}
    {room&&session&&<RoomComms key={session.code} code={session.code} token={session.token} ownId={room.ownId} players={room.players} playing={!!playing} paused={paused}/>}
    {playing&&now-lastSignalRef.current>2200&&<div className="connection-recovering" role="status">信号不稳定，已暂停移动，正在同步…</div>}{error&&<div className={`notice error ${playing?"in-game":""}`} role="alert"><span>{error}</span><button onClick={()=>setError("")} aria-label="关闭提示"><Icon kind="close" size={16}/></button></div>}{notice&&<div className="notice success" role="status">{notice}</div>}{shareUrl&&<div className="share-backdrop"><div className="share-card"><button className="icon-button modal-close" onClick={()=>setShareUrl("")} aria-label="关闭邀请链接"><Icon kind="close"/></button><h2>把信号传给室友</h2><p>复制下面的链接，或告诉室友房间码 {room?.code}。</p><input aria-label="邀请链接" readOnly value={shareUrl} onFocus={e=>e.target.select()}/><button className="button primary full" onClick={()=>setShareUrl("")}>完成</button></div></div>}{rules&&<Rules close={()=>setRules(false)} playing={!!playing}/>} {!playing&&<footer className="menu-footer"><span className="menu-footer-label">SURVIVAL PROTOCOL</span><div className="menu-footer-steps"><span><b>01</b>恢复电源</span><span><b>02</b>躲避实体</span><span><b>03</b>抵达出口</span></div><span className="menu-footer-note">戴上耳机，手机横屏体验。</span></footer>}
  </main>;
}
