import { useEffect, useRef, useState } from "react";
import type { PublicPlayer } from "../lib/game";
import { createRoomVoice } from "../lib/voice";
import "./comms.css";

type Peer = { playerId: string; name: string; mic: boolean };
type Connection = "connecting" | "ready" | "reconnecting" | "closed";
type Props = { code: string; token: string; ownId: string; players: PublicPlayer[]; playing: boolean; paused?: boolean };
const PLAYER_COLORS = ["#f3d16b", "#84c7c1", "#cc9dca", "#ee9a78"];

function VoiceIcon({ kind }: { kind: "mic" | "speaker" | "close" | "wave" }) {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{kind === "mic" ? <><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-3 0h6"/></> : kind === "speaker" ? <><path d="M11 4 6 8H3v8h3l5 4Z"/><path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></> : kind === "close" ? <path d="m6 6 12 12M18 6 6 18"/> : <path d="M4 9v6m4-9v12m4-15v18m4-15v12m4-9v6"/>}</svg>;
}

export default function RoomComms({ code, token, ownId, players, playing, paused = false }: Props) {
  const [connection, setConnection] = useState<Connection>("connecting");
  const [peers, setPeers] = useState<Peer[]>([]);
  const [listening, setListening] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [microphone, setMicrophone] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [micPending, setMicPending] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [speaking, setSpeaking] = useState<Record<string, number>>({});
  const [clock, setClock] = useState(Date.now());
  const socketRef = useRef<WebSocket | null>(null);
  const voiceRef = useRef<ReturnType<typeof createRoomVoice> | null>(null);
  const readyRef = useRef(false);
  const micRef = useRef(false);
  const ownRef = useRef(ownId);
  const mountedRef = useRef(true);
  const operationRef = useRef(0);
  ownRef.current = ownId;

  useEffect(() => {
    mountedRef.current = true;
    let disposed = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let authTimer: ReturnType<typeof setTimeout> | undefined;
    const voice = createRoomVoice({
      onPacket: (audio, seq) => {
        const ws = socketRef.current;
        if (readyRef.current && micRef.current && ws?.readyState === WebSocket.OPEN && ws.bufferedAmount < 64000) ws.send(JSON.stringify({ type: "voice", audio, seq }));
      },
      onSpeaking: active => {
        if (!disposed) setSpeaking(current => ({ ...current, [ownRef.current]: active ? Infinity : 0 }));
      },
      onMicrophone: enabled => {
        micRef.current = enabled;
        if (!disposed) setMicrophone(enabled);
        const ws = socketRef.current;
        if (readyRef.current && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "mic", enabled }));
      },
      onError: message => { if (!disposed) { setVoiceError(message); setVoiceBusy(false); setMicPending(false); } },
    });
    voiceRef.current = voice;
    const connect = () => {
      if (disposed) return;
      readyRef.current = false;
      setConnection(attempt ? "reconnecting" : "connecting");
      const ws = new WebSocket(`${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/api/comms`);
      socketRef.current = ws;
      ws.onopen = () => {
        if (disposed) { ws.close(); return; }
        ws.send(JSON.stringify({ type: "auth", code, token }));
        authTimer = setTimeout(() => { if (!readyRef.current) ws.close(4000, "Authentication timeout"); }, 8000);
      };
      ws.onmessage = event => {
        if (disposed || socketRef.current !== ws) return;
        let data: Record<string, unknown>;
        try { data = JSON.parse(String(event.data)); } catch { return; }
        if (data.type === "ready") {
          clearTimeout(authTimer);
          readyRef.current = true;
          attempt = 0;
          setConnection("ready");
          setConnectionError("");
          if (Array.isArray(data.peers)) setPeers(data.peers as Peer[]);
        } else if (data.type === "peers" && Array.isArray(data.peers)) {
          setPeers(data.peers as Peer[]);
        } else if (data.type === "voice" && typeof data.playerId === "string" && typeof data.audio === "string") {
          voice.play(data.playerId, data.audio);
          setSpeaking(current => ({ ...current, [data.playerId as string]: Date.now() + 500 }));
        } else if (data.type === "error" && typeof data.message === "string") {
          setConnectionError(data.message);
        }
      };
      ws.onclose = event => {
        if (disposed || socketRef.current !== ws) return;
        clearTimeout(authTimer);
        readyRef.current = false;
        micRef.current = false;
        operationRef.current += 1;
        setMicrophone(false); setVoiceBusy(false); setMicPending(false);
        setPeers([]); setSpeaking({});
        void voice.setMicrophone(false).catch(() => {});
        if (event.code === 4401 || event.code === 4409) {
          setConnection("closed");
          setConnectionError(event.code === 4409 ? "语音已在另一个页面接入，请使用同一个页面游玩。" : "语音身份已失效，请离开后重新加入房间。");
          return;
        }
        attempt += 1;
        setConnection("reconnecting");
        setConnectionError("语音正在重连，麦克风已关闭。重连后请重新开麦。");
        retry = setTimeout(connect, Math.min(15000, 800 * 2 ** Math.min(attempt - 1, 5)) + Math.random() * 400);
      };
      ws.onerror = () => { /* Retry is handled by the close event. */ };
    };
    connect();
    const tick = setInterval(() => setClock(Date.now()), 200);
    return () => {
      disposed = true;
      mountedRef.current = false;
      readyRef.current = false; micRef.current = false;
      operationRef.current += 1;
      clearTimeout(retry); clearTimeout(authTimer); clearInterval(tick);
      const ws = socketRef.current;
      socketRef.current = null;
      ws?.close(1000, "Left room");
      voice.stop(); voiceRef.current = null;
    };
  }, [code, token]);

  const enableListening = async () => {
    const voice = voiceRef.current;
    if (!voice || connection !== "ready" || voiceBusy) return;
    const operation = ++operationRef.current;
    setVoiceBusy(true); setVoiceError("");
    try {
      await voice.startListening();
      if (!mountedRef.current || operation !== operationRef.current) return;
      const mute = listening ? !deafened : false;
      voice.setDeafened(mute); setListening(true); setDeafened(mute);
    } catch (error) {
      if (mountedRef.current && operation === operationRef.current) setVoiceError(error instanceof Error ? error.message : "无法开启语音收听，请重试。");
    } finally { if (mountedRef.current && operation === operationRef.current) setVoiceBusy(false); }
  };

  const toggleMicrophone = async () => {
    const voice = voiceRef.current;
    if (!voice) return;
    if (micPending) {
      operationRef.current += 1;
      setMicPending(false); setVoiceBusy(false); setVoiceError("");
      await voice.setMicrophone(false).catch(() => {});
      return;
    }
    if (connection !== "ready" || voiceBusy) return;
    const enable = !micRef.current;
    const operation = ++operationRef.current;
    setVoiceBusy(true); setMicPending(enable); setVoiceError("");
    try {
      if (enable) {
        await voice.startListening();
        if (!mountedRef.current || !readyRef.current || operation !== operationRef.current) return;
        voice.setDeafened(false); setListening(true); setDeafened(false);
      }
      await voice.setMicrophone(enable);
      if (enable && (!readyRef.current || operation !== operationRef.current)) await voice.setMicrophone(false);
    } catch (error) {
      if (mountedRef.current && operation === operationRef.current && !(error instanceof Error && error.name === "AbortError")) setVoiceError(error instanceof Error ? error.message : "无法使用麦克风，请检查浏览器权限。");
    } finally {
      if (mountedRef.current && operation === operationRef.current) { setVoiceBusy(false); setMicPending(false); }
    }
  };

  const connected = connection === "ready";
  const connectionText = connected ? "小队通道已连接" : connection === "connecting" ? "语音连接中" : connection === "reconnecting" ? "语音重连中" : "语音连接已关闭";
  const voiceText = micPending ? "等待麦克风授权" : microphone ? deafened ? "麦克风开启 · 收听静音" : "麦克风已开启" : listening ? deafened ? "收听已静音" : "正在收听 · 麦克风关闭" : "语音未开启";
  const activeSpeakers = players.filter(p => (speaking[p.id] || 0) > clock);
  const error = voiceError || connectionError;
  return <aside data-room-comms className={`room-comms ${playing ? "is-playing" : "is-menu"} ${paused?"is-paused":""}`} aria-label="小队实时语音" onKeyDown={event=>{if(event.key===" "||event.key==="Enter")event.stopPropagation();}}>
    <div className="voice-dock">
      <div className="voice-heading"><span><i className={connected?"online":""}/>{micPending?"等待麦克风授权":connected?"小队语音":connectionText}</span><small>{voiceText}</small></div>
      <div className="voice-controls">
        <button className={`voice-control voice-mic ${microphone ? "is-active" : ""} ${(speaking[ownId] || 0)>clock ? "is-speaking" : ""}`} onClick={()=>void toggleMicrophone()} disabled={!connected || (voiceBusy&&!micPending)} aria-label={micPending ? "取消开启麦克风" : microphone ? "关闭麦克风" : "开启麦克风"} aria-pressed={microphone} aria-busy={micPending} title={micPending?"取消开启麦克风":microphone?"关闭麦克风":"开启麦克风，自动收听队友"}><span className="voice-icon"><VoiceIcon kind="mic"/>{!microphone&&<i className="voice-slash"/>}</span><span>{micPending?"取消开麦":microphone?"关闭麦克风":"开启麦克风"}</span></button>
        <button className={`voice-control voice-listen ${listening && !deafened ? "is-active" : ""}`} onClick={()=>void enableListening()} disabled={!connected || voiceBusy} aria-label={!listening ? "开启语音收听，不开启麦克风" : deafened ? "恢复语音收听" : "静音队友语音"} aria-pressed={listening && !deafened} title={!listening?"只收听队友，不开启麦克风":deafened?"恢复收听":"静音收听"}><span className="voice-icon"><VoiceIcon kind="speaker"/>{deafened&&<i className="voice-slash"/>}</span><span>{!listening?"仅收听":deafened?"恢复收听":"静音收听"}</span></button>
      </div>
      <div className="voice-members" aria-label="队员麦克风状态">{players.map(player=>{const peer=peers.find(p=>p.playerId===player.id);const mic=player.id===ownId?microphone:!!peer?.mic;const speaks=(speaking[player.id]||0)>clock;const label=`${player.name}${player.id===ownId?"（你）":""}：${!peer?"语音未连接":mic?speaks?"正在说话":"麦克风开启":"麦克风关闭"}`;return <div className={`voice-member ${speaks?"is-speaking":""} ${!peer?"is-disconnected":""}`} key={player.id} style={{"--member-color":PLAYER_COLORS[player.color]} as React.CSSProperties} title={label} aria-label={label}><i/><span>{player.name}{player.id===ownId?" · 你":""}</span><span className={`voice-member-mic ${mic?"on":""}`}><VoiceIcon kind={speaks?"wave":"mic"}/>{!mic&&<i className="voice-slash"/>}</span></div>;})}</div>
    </div>
    {activeSpeakers.length>0&&<div className="voice-speaking" role="status"><VoiceIcon kind="wave"/><span>{activeSpeakers.map(p=>p.id===ownId?"你":p.name).join("、")}正在说话</span></div>}
    {error&&<div className="voice-error" role="status"><p>{error}</p><button aria-label="关闭语音提示" onClick={()=>{setVoiceError("");setConnectionError("");}}><VoiceIcon kind="close"/></button></div>}
  </aside>;
}
