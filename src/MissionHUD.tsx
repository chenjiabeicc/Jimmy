import type { Generator, PublicPlayer, PublicRoom, SwitchChoice } from "../lib/game";
import "./mission.css";

export type MissionHUDProps = {
  room: PublicRoom;
  me: PublicPlayer;
  nearbyGenerator?: Generator;
  busy: boolean;
  paused: boolean;
  onRepair: (choice: SwitchChoice) => void;
};

function MissionIcon({kind}:{kind:"power"|"card"|"exit"|"fuse"}) {
  return <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{kind==="power"?<path d="m13 2-8 12h6l-1 8 9-13h-7l1-7Z"/>:kind==="card"?<><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M7 14h3m4 0h3"/></>:kind==="exit"?<path d="M10 4H4v16h6M14 8l4 4-4 4M9 12h9"/>:<><rect x="8" y="4" width="8" height="16" rx="2"/><path d="M8 8h8M8 16h8m-4-8-2 4h4l-2 4"/></>}</svg>;
}

const STAGE_LABELS:Record<PublicRoom["director"]["stage"],string>={quiet:"暂时平静",warning:"异动逼近",blackout:"灯光熄灭",hunt:"实体正在活动",recovery:"灯光恢复中"};
const EVENT_LABELS:Record<PublicRoom["director"]["eventKind"],string>={power:"供电异常",whispers:"走廊传来低语",stalker:"走廊出现异动"};

export default function MissionHUD({room,me,nearbyGenerator,busy,paused,onRepair}:MissionHUDProps) {
  if(room.phase!=="playing"||paused)return null;
  const generator=nearbyGenerator;
  const repair=!!generator&&generator.fuseInserted&&!generator.active&&!me.downed&&!me.escaped;
  const stage=room.director.stage;
  const alarming=stage==="warning"||stage==="blackout"||stage==="hunt";
  const card=room.world.keycard;
  const required=room.world.requiredGenerators;
  const powered=room.stats.activated;
  const cardText=card?.collected?"已取得":card?.available?"待取得":"未出现";
  const exitAuthorized=powered===required&&!!card?.collected;
  const stageText=stage==="warning"?EVENT_LABELS[room.director.eventKind]:STAGE_LABELS[stage];
  const generatorNumber=generator?room.world.generators.findIndex(item=>item.id===generator.id)+1:0;
  return <aside className={`mission-hud ${repair?"is-repairing":""} ${alarming?"is-alert":""}`} aria-label="当前逃生任务">
    <div className="mission-status-line"><span className={`mission-stage stage-${stage}`}><i/>{stageText}</span>{me.carrying&&<span className="mission-carry"><MissionIcon kind="fuse"/>携带保险丝</span>}</div>
    <div className="mission-progress" aria-label="逃生任务进度">
      <span className={room.mission.step==="fuses"?"current":powered===required?"complete":""} aria-current={room.mission.step==="fuses"?"step":undefined}><MissionIcon kind="power"/><b>{powered}/{required}</b><em>电源</em></span>
      <i className="mission-divider"/>
      <span className={room.mission.step==="keycard"?"current":card?.collected?"complete":""} aria-current={room.mission.step==="keycard"?"step":undefined}><MissionIcon kind="card"/><b>{cardText}</b><em>门禁卡</em></span>
      <i className="mission-divider"/>
      <span className={room.mission.step==="escape"?"current":""} aria-current={room.mission.step==="escape"?"step":undefined}><MissionIcon kind="exit"/><b>{exitAuthorized?"已授权":"未授权"}</b><em>出口</em></span>
    </div>
    {!repair&&<p className="mission-hint" title={room.mission.hint}>{room.mission.hint}</p>}
    {repair&&generator&&<section className="repair-strip" aria-label={`电源 ${generatorNumber} 电路维修`}>
      <div className="repair-heading"><span>电源 {String(generatorNumber).padStart(2,"0")} <b>接通电路</b></span><small>{generator.progress}/{generator.sequence.length} 已完成</small></div>
      <div className="repair-sequence" aria-label={`按顺序操作：${generator.sequence.map(choice=>choice+1).join("、")}`}><span>顺序</span><ol>{generator.sequence.map((choice,index)=><li key={index} className={index<generator.progress?"is-done":index===generator.progress?"is-next":""} aria-label={`第${index+1}步：开关${choice+1}${index<generator.progress?"，已完成":""}`}><b>{choice+1}</b>{index<generator.sequence.length-1&&<i aria-hidden="true">›</i>}</li>)}</ol><small>依次合上开关</small></div>
      <div className="repair-switches">{([0,1,2] as const).map(choice=><button key={choice} type="button" disabled={busy} onClick={event=>{event.currentTarget.blur();onRepair(choice);}} onPointerDown={event=>event.stopPropagation()} aria-label={`合上开关 ${choice+1}`}><span className="repair-toggle" aria-hidden="true"><i/></span><b>{choice+1}</b><span>开关</span></button>)}</div>
    </section>}
  </aside>;
}
