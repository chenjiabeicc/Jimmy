export type Phase = "lobby" | "playing" | "won" | "lost";
export type Point = { x: number; z: number };
export type GameInput = Point & { yaw: number; sprint: boolean; seq: number; path?: Point[] };
export type SwitchChoice = 0 | 1 | 2;
export type Generator = Point & { id: string; active: boolean; fuseInserted: boolean; sequence: SwitchChoice[]; progress: number };
export type Fuse = Point & { id: string; takenBy: string | null; used: boolean };
export type Keycard = Point & { collected: boolean; available: boolean };
export type Director = { stage: "quiet" | "warning" | "blackout" | "hunt" | "recovery"; eventId: number; eventKind: "power" | "whispers" | "stalker"; stageUntil: number; intensity: number };
export type Mission = { step: "fuses" | "keycard" | "escape"; hint: string };
export type PublicEnemy = Point & {
  id: string; yaw: number; mode: "dormant" | "patrol" | "hunt"; active: boolean;
  motion: "stalk" | "windup" | "rush" | "chase" | "recover";
  motionUntil: number; cueId: number; cueTargetId: string | null;
};
export type PublicPlayer = Point & {
  id: string; name: string; color: number; ready: boolean; yaw: number;
  hp: number; stamina: number; downed: boolean; escaped: boolean;
  connected: boolean; seq: number; lastHitUntil: number;
  carrying: string | null; scareUntil: number; scareId: number;
};
export type PublicWorld = {
  grid: string[]; width: number; height: number; spawn: Point; exit: Point;
  generators: Generator[]; enemies: PublicEnemy[]; requiredGenerators: number;
  fuses: Fuse[]; keycard: Keycard | null;
};
export type PublicRoom = {
  code: string; phase: Phase; hostId: string; ownId: string; serverNow: number;
  deadline: number; players: PublicPlayer[]; world: PublicWorld;
  event: { text: string; until: number };
  director: Director; mission: Mission;
  stats: { activated: number; total: number; escaped: number; totalPlayers: number; remainingSeconds: number };
};
export type Player = Omit<PublicPlayer, "connected"> & {
  token: string; lastSeen: number; lastInput: number; noiseUntil: number; moveCredit: number;
  lastScareAt: number; lastScareEventId: number;
};
type Enemy = PublicEnemy & {
  patrol: number; target: Point; lastPathAt: number; targetId: string | null;
  memoryUntil: number; attackAt: number; attackTargetId: string | null;
  ambushCooldownUntil: number; rushTarget: Point | null;
};
export type Room = {
  code: string; phase: Phase; hostId: string; players: Player[];
  createdAt: number; expiresAt: number; deadline: number; lastTick: number;
  world: Omit<PublicWorld, "enemies"> & { enemies: Enemy[] };
  event: { text: string; until: number }; startedAt: number;
  director: Director; mission: Mission; firstFuseAt: number | null;
};
export type GameRequest = {
  action?: string; code?: string; token?: string; name?: string;
  ready?: boolean; input?: GameInput; choice?: SwitchChoice;
};
export class GameError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export const WALK_SPEED = 2.1;
export const SPRINT_SPEED = 3.4;
export const PLAYER_RADIUS = 0.18;
export const ROUND_MS = 10 * 60 * 1000;
const SIZE = 21;
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const cellKey = (p: Point) => `${Math.floor(p.x)},${Math.floor(p.z)}`;
const DIRECTIONS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const randomMs = (min: number, max: number) => Math.floor(min + Math.random() * (max - min + 1));
const initialDirector = (): Director => ({ stage: "quiet", eventId: 0, eventKind: "power", stageUntil: 0, intensity: 0 });
const initialMission = (): Mission => ({ step: "fuses", hint: "寻找 3 枚保险丝，装入发电机，再按面板线索依次接通三个开关。" });

export function normalizeName(name: unknown): string {
  if (typeof name !== "string") throw new GameError("先给自己起一个昵称。");
  const clean = name.replace(/[\x00-\x1f\x7f<>]/g, "").trim().slice(0, 16);
  if (!clean) throw new GameError("先给自己起一个昵称。");
  return clean;
}
function shuffled<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
function floorAt(grid: string[], x: number, z: number): boolean {
  return grid[Math.floor(z)]?.[Math.floor(x)] === ".";
}
export function canStand(grid: string[], x: number, z: number, radius = PLAYER_RADIUS): boolean {
  return [[-radius,-radius],[-radius,radius],[radius,-radius],[radius,radius],[0,0]]
    .every(([dx,dz]) => floorAt(grid,x+dx,z+dz));
}
function path(grid: string[], from: Point, to: Point): Point[] {
  const sx = Math.floor(from.x), sz = Math.floor(from.z);
  const tx = Math.floor(to.x), tz = Math.floor(to.z);
  if (sx === tx && sz === tz) return [{x: tx + .5,z: tz + .5}];
  const queue = [{x:sx,z:sz}], previous = new Map<string,Point|null>();
  previous.set(`${sx},${sz}`,null);
  for(let cursor=0;cursor<queue.length;cursor++) {
    const p=queue[cursor];
    for(const [dx,dz] of DIRECTIONS) {
      const q={x:p.x+dx,z:p.z+dz}, key=`${q.x},${q.z}`;
      if(previous.has(key)||!floorAt(grid,q.x,q.z)) continue;
      previous.set(key,p); queue.push(q);
      if(q.x===tx&&q.z===tz) {
        const result:Point[]=[];let current:Point|null=q;
        while(current&&(current.x!==sx||current.z!==sz)) {
          result.unshift({x:current.x+.5,z:current.z+.5});
          current=previous.get(`${current.x},${current.z}`)??null;
        }
        return result;
      }
    }
  }
  return [];
}
function lineOfSight(grid: string[], a: Point, b: Point): boolean {
  const count = Math.max(1,Math.ceil(distance(a,b)*8));
  for(let i=1;i<=count;i++) if(!floorAt(grid,a.x+(b.x-a.x)*i/count,a.z+(b.z-a.z)*i/count)) return false;
  return true;
}
function initialViewYaw(grid: string[], point: Point): number {
  const visibleDistance=(yaw:number)=>{
    const dx=Math.cos(yaw),dz=Math.sin(yaw);
    for(let depth=.08;depth<=20;depth+=.08) {
      if(!canStand(grid,point.x+dx*depth,point.z+dz*depth,.06))return depth;
    }
    return 20;
  };
  let bestYaw=0,bestScore=-1;
  for(let direction=0;direction<16;direction++) {
    const yaw=direction*Math.PI/8;
    // Prefer a long view with breathing room on both sides, rather than a crack at a corner.
    const depth=visibleDistance(yaw);
    const sideClearance=Math.min(visibleDistance(yaw-.22),visibleDistance(yaw+.22));
    const score=depth+sideClearance*.12;
    if(score>bestScore){bestYaw=yaw;bestScore=score;}
  }
  return bestYaw;
}
function makeWorld(): Room["world"] {
  const cells=Array.from({length:SIZE},()=>Array<string>(SIZE).fill("#"));
  const stack=[{x:1,z:1}]; cells[1][1]=".";
  while(stack.length) {
    const current=stack[stack.length-1];
    const options=shuffled(DIRECTIONS).filter(([dx,dz])=>{
      const x=current.x+dx*2,z=current.z+dz*2;
      return x>0&&z>0&&x<SIZE-1&&z<SIZE-1&&cells[z][x]==="#";
    });
    if(!options.length){stack.pop();continue;}
    const [dx,dz]=options[0], next={x:current.x+dx*2,z:current.z+dz*2};
    cells[current.z+dz][current.x+dx]=".";cells[next.z][next.x]=".";stack.push(next);
  }
  // Loops keep four people from getting trapped behind one another.
  for(let z=1;z<SIZE-1;z++)for(let x=1;x<SIZE-1;x++) {
    if(cells[z][x]==="#"&&Math.random()<.16&&
      ((cells[z][x-1]==="."&&cells[z][x+1]===".")||(cells[z-1][x]==="."&&cells[z+1][x]==="."))) cells[z][x]=".";
  }
  const carveRoom=(x:number,z:number,width:number,height:number)=>{
    for(let row=z;row<z+height;row++)for(let column=x;column<x+width;column++)cells[row][column]=".";
  };
  // Each room overlaps the connected odd-cell maze. Corridors remain between the offices.
  const officeRooms=[
    {x:7+Math.floor(Math.random()*2),z:2,width:4,height:4},
    {x:14+Math.floor(Math.random()*2),z:7+Math.floor(Math.random()*2),width:4,height:3},
    {x:2+Math.floor(Math.random()*2),z:11+Math.floor(Math.random()*2),width:4,height:4},
    {x:11+Math.floor(Math.random()*2),z:15+Math.floor(Math.random()*2),width:5,height:3},
  ];
  for(const room of officeRooms)carveRoom(room.x,room.z,room.width,room.height);
  // The entry opens into a two-person-wide hall, so the first view shows an actual route.
  carveRoom(1,1,4,4);
  carveRoom(5,2,4,2);
  const grid=cells.map(row=>row.join("")), spawn={x:3,z:3};
  const floors:Point[]=[];
  for(let z=1;z<SIZE-1;z++)for(let x=1;x<SIZE-1;x++)if(cells[z][x]===".")floors.push({x:x+.5,z:z+.5});
  const distant=floors.map(p=>({p,length:path(grid,spawn,p).length})).sort((a,b)=>b.length-a.length);
  const exit=distant[0].p;
  const generators:Generator[]=[];
  // Place objectives across different areas instead of clustering them beside the exit.
  for(const separation of [7,6,5]) {
    while(generators.length<3) {
      const candidates=distant.filter(({p})=>distance(p,exit)>=4&&distance(p,spawn)>=7&&
        generators.every(g=>distance(g,p)>=separation));
      if(!candidates.length)break;
      candidates.sort((a,b)=>{
        const score=({p,length}:{p:Point;length:number})=>{
          const spread=Math.min(distance(p,spawn),distance(p,exit),...generators.map(g=>distance(p,g)));
          const openSides=DIRECTIONS.filter(([dx,dz])=>floorAt(grid,p.x+dx,p.z+dz)).length;
          return spread+openSides*.18+length*.015;
        };
        return score(b)-score(a);
      });
      generators.push({...candidates[0].p,id:`generator-${generators.length+1}`,active:false,fuseInserted:false,sequence:shuffled<SwitchChoice>([0,1,2]),progress:0});
    }
  }
  const enemyPoints=distant.filter(({p})=>distance(p,spawn)>12).map(({p})=>p);
  const enemies:Enemy[]=[0].map((i)=>{
    const p=enemyPoints[Math.min(enemyPoints.length-1,i*Math.floor(enemyPoints.length/2))]??exit;
    return {...p,id:`entity-${i+1}`,yaw:0,mode:"dormant",active:false,motion:"stalk",motionUntil:0,cueId:0,cueTargetId:null,patrol:i*17,target:{...p},lastPathAt:0,targetId:null,memoryUntil:0,attackAt:0,attackTargetId:null,ambushCooldownUntil:0,rushTarget:null};
  });
  const fuses:Fuse[]=[];
  for(let i=0;i<3;i++) {
    const candidates=shuffled(floors).filter(p=>distance(p,spawn)>=3.5&&distance(p,exit)>=3&&generators.every(g=>distance(p,g)>=3)&&fuses.every(f=>distance(p,f)>=4));
    const nearby=i===0?candidates.filter(p=>distance(p,spawn)<=9):candidates;
    const p=nearby[0]??candidates[0]??floors.find(p=>!fuses.some(f=>cellKey(f)===cellKey(p))&&generators.every(g=>distance(p,g)>=2))!;
    fuses.push({...p,id:`fuse-${i+1}`,takenBy:null,used:false});
  }
  return {grid,width:SIZE,height:SIZE,spawn,exit,generators,enemies,fuses,keycard:null,requiredGenerators:3};
}
function makePlayer(name: string, color: number, spawn: Point, now: number, yaw: number): Player {
  return {id:crypto.randomUUID(),token:crypto.randomUUID(),name,color,ready:false,
    ...spawn,yaw,hp:3,stamina:100,downed:false,escaped:false,seq:0,
    lastHitUntil:now+8000,lastSeen:now,lastInput:now,noiseUntil:0,moveCredit:0,carrying:null,scareUntil:0,scareId:0,lastScareAt:0,lastScareEventId:-1};
}
export function createRoom(code:string,name:string,now=Date.now()):{room:Room;token:string} {
  const world=makeWorld(),player=makePlayer(normalizeName(name),0,world.spawn,now,initialViewYaw(world.grid,world.spawn));
  const room:Room={code,phase:"lobby",hostId:player.id,players:[player],createdAt:now,
    expiresAt:now+6*60*60*1000,deadline:0,lastTick:now,startedAt:0,world,
    director:initialDirector(),mission:initialMission(),firstFuseAt:null,
    event:{text:"灯还亮着。等室友到齐，就一起进去。",until:now+10000}};
  return {room,token:player.token};
}
export function joinRoom(room:Room,name:string,now=Date.now()):string {
  if(room.phase!=="lobby")throw new GameError("这局已经开始，等朋友回到大厅后再加入。",409);
  room.players=room.players.filter(p=>now-p.lastSeen<45000);
  if(room.players.length>=4)throw new GameError("房间已经有四个人了。",409);
  const normalized=normalizeName(name);
  if(room.players.some(p=>p.name===normalized))throw new GameError("这个昵称有人用了，换一个吧。",409);
  const color=[0,1,2,3].find(c=>!room.players.some(p=>p.color===c))??0;
  const player=makePlayer(normalized,color,room.world.spawn,now,initialViewYaw(room.world.grid,room.world.spawn));room.players.push(player);
  if(!room.players.some(p=>p.id===room.hostId))room.hostId=player.id;
  return player.token;
}
export function authenticate(room:Room,token:unknown):Player {
  if(typeof token!=="string")throw new GameError("房间身份已失效，请重新加入。",403);
  const player=room.players.find(p=>p.token===token);
  if(!player)throw new GameError("房间身份已失效，请重新加入。",403);
  return player;
}
export function touchPlayer(room:Room,token:unknown,now=Date.now()):Player {
  upgradeRoom(room,now);
  const player=authenticate(room,token);player.lastSeen=now;
  if(room.phase==="lobby")room.players=room.players.filter(other=>other.id===player.id||now-other.lastSeen<45000);
  const host=room.players.find(other=>other.id===room.hostId);
  if(!host||now-host.lastSeen>=45000) {
    room.hostId=player.id;
    announce(room,`${player.name} 成为了新房主。`,now);
  }
  return player;
}
function announce(room:Room,text:string,now:number) {room.event={text,until:now+6500};}
function resetObjectives(room:Room,now:number) {
  room.world=makeWorld();room.deadline=0;room.startedAt=0;room.lastTick=now;
  room.director=initialDirector();room.mission=initialMission();room.firstFuseAt=null;
  for(const p of room.players){p.ready=false;p.hp=3;p.downed=false;p.escaped=false;p.stamina=100;p.seq=0;p.carrying=null;p.scareId=0;p.scareUntil=0;p.lastScareAt=0;p.lastScareEventId=-1;p.noiseUntil=0;p.moveCredit=0;p.x=room.world.spawn.x;p.z=room.world.spawn.z;p.yaw=initialViewYaw(room.world.grid,p);}
}
function upgradeRoom(room:Room,now:number) {
  if(room.director&&room.world.fuses&&room.world.enemies.length===1&&'active' in room.world.enemies[0]) {
    for(const enemy of room.world.enemies)initializeMotion(enemy,now);
    for(const player of room.players) {
      // Preserve an existing round's latest scare and suppress another overlay
      // in that event when loading an older SQLite player record.
      if(!Number.isFinite(player.lastScareAt))player.lastScareAt=Math.max(0,(player.scareUntil||0)-750);
      if(!Number.isSafeInteger(player.lastScareEventId))player.lastScareEventId=player.scareId>0?room.director.eventId:-1;
    }
    return;
  }
  room.phase="lobby";resetObjectives(room,now);
  announce(room,"任务已更新：保险丝、电路维修与门禁卡。请重新准备后开始。",now);
}
function start(room:Room,now:number) {
  room.phase="playing";room.startedAt=now;room.lastTick=now;room.deadline=now+ROUND_MS;
  room.director={...initialDirector(),stageUntil:now+randomMs(35000,55000)};room.mission=initialMission();room.firstFuseAt=null;
  const offsets=[[-.45,-.45],[.45,-.45],[-.45,.45],[.45,.45]];
  room.players.forEach((p,i)=>{
    p.x=room.world.spawn.x+offsets[i][0];p.z=room.world.spawn.z+offsets[i][1];
    p.yaw=initialViewYaw(room.world.grid,p);p.hp=3;p.stamina=100;p.downed=false;p.escaped=false;
    p.lastInput=now;p.lastSeen=now;p.lastHitUntil=now+8000;p.noiseUntil=0;p.seq=0;p.moveCredit=0;
    p.carrying=null;p.scareUntil=0;p.scareId=0;p.lastScareAt=0;p.lastScareEventId=-1;
  });
  announce(room,"先找保险丝，每人只能带一枚。装入发电机后，按显示的顺序接通电路。",now);
}
function assessOutcome(room:Room,now:number) {
  if(room.phase!=="playing")return;
  if(now>=room.deadline){room.phase="lost";announce(room,"应急电源耗尽。你们没能及时离开。",now);return;}
  const active=room.players.filter(p=>now-p.lastSeen<45000||p.escaped);
  if(!active.length)return;
  const standing=active.filter(p=>!p.downed&&!p.escaped);
  if(!standing.length) {
    const escaped=room.players.filter(p=>p.escaped).length;
    room.phase=escaped?"won":"lost";
    announce(room,escaped?`${escaped} 人成功逃出。走廊终于安静了。`:"所有人都倒下了。下次，别分得太远。",now);
  }
}
function floorPoints(grid:string[]):Point[] {
  const result:Point[]=[];
  for(let z=1;z<grid.length-1;z++)for(let x=1;x<grid[z].length-1;x++)if(grid[z][x]===".")result.push({x:x+.5,z:z+.5});
  return result;
}
function standingPlayers(room:Room,now:number) {return room.players.filter(p=>!p.downed&&!p.escaped&&now-p.lastSeen<45000);}
function watchingPlayers(room:Room,now:number) {return room.players.filter(p=>now-p.lastSeen<45000);}
function initializeMotion(enemy:Enemy,now:number) {
  // An existing SQLite round receives only new AI defaults, never new objectives
  // or a reset. A short grace period avoids surprising an already-active room.
  if(!["stalk","windup","rush","chase","recover"].includes(enemy.motion))enemy.motion=enemy.active&&enemy.mode==="hunt"?"chase":"stalk";
  if(!Number.isFinite(enemy.motionUntil))enemy.motionUntil=0;
  if(!Number.isSafeInteger(enemy.cueId)||enemy.cueId<0)enemy.cueId=0;
  if(typeof enemy.cueTargetId!=="string")enemy.cueTargetId=null;
  if(!Number.isFinite(enemy.ambushCooldownUntil))enemy.ambushCooldownUntil=now+16000;
  if(!enemy.rushTarget||!Number.isFinite(enemy.rushTarget.x)||!Number.isFinite(enemy.rushTarget.z))enemy.rushTarget=null;
}
function cornerRoute(grid:string[],from:Point,to:Point):Point[]|null {
  if(lineOfSight(grid,from,to))return null;
  const route=path(grid,from,to);
  if(route.length<3||route.length>10)return null;
  let previous={x:Math.floor(from.x)+.5,z:Math.floor(from.z)+.5};
  let lastDirection:Point|null=null,firstTurn=-1;
  for(let i=0;i<route.length;i++) {
    const point=route[i],direction={x:Math.sign(point.x-previous.x),z:Math.sign(point.z-previous.z)};
    if(lastDirection&&(direction.x!==lastDirection.x||direction.z!==lastDirection.z)){firstTurn=i;break;}
    lastDirection=direction;previous=point;
  }
  // The entity must actually round a nearby bend, not sprint an arbitrary
  // straight corridor or choose a long maze detour that never reaches the corner.
  return firstTurn>=1&&firstTurn<=4?route:null;
}
function sleepEntity(room:Room) {
  for(const e of room.world.enemies){e.active=false;e.mode="dormant";e.motion="stalk";e.motionUntil=0;e.cueTargetId=null;e.rushTarget=null;e.targetId=null;e.memoryUntil=0;e.attackAt=0;e.attackTargetId=null;}
}
function wakeEntity(room:Room,now:number):boolean {
  const enemy=room.world.enemies[0];if(!enemy)return false;
  if(enemy.active)return true;
  const players=standingPlayers(room,now);if(!players.length)return false;
  const watchers=watchingPlayers(room,now);
  const hidden=shuffled(floorPoints(room.world.grid)).filter(point=>watchers.every(p=>distance(point,p)>=5&&!lineOfSight(room.world.grid,point,p)));
  // Never materialize in view or beside a player, even if all good cells are occupied.
  const close=hidden.filter(point=>Math.min(...players.map(p=>distance(point,p)))<=11);
  const corner=hidden.find(point=>players.some(p=>cornerRoute(room.world.grid,point,p)));
  const point=corner??close[0]??hidden[0];if(!point)return false;
  enemy.x=point.x;enemy.z=point.z;enemy.active=true;enemy.mode="patrol";enemy.motion="stalk";enemy.motionUntil=0;enemy.cueTargetId=null;enemy.rushTarget=null;enemy.target={...point};enemy.lastPathAt=0;enemy.targetId=null;enemy.memoryUntil=0;enemy.attackAt=0;enemy.attackTargetId=null;
  return true;
}
function prepareAmbush(room:Room,enemy:Enemy,now:number):boolean {
  if(now<enemy.ambushCooldownUntil)return false;
  const watchers=watchingPlayers(room,now),grid=room.world.grid;
  if(watchers.some(p=>distance(enemy,p)<2.5||lineOfSight(grid,enemy,p)))return false;
  const options=standingPlayers(room,now).filter(p=>distance(enemy,p)<=8.5).map(player=>({player,route:cornerRoute(grid,enemy,player)})).filter(item=>item.route!==null);
  options.sort((a,b)=>a.route!.length-b.route!.length);
  const target=options[0]?.player;if(!target)return false;
  enemy.motion="windup";enemy.motionUntil=now+randomMs(900,1200);enemy.cueId++;enemy.cueTargetId=target.id;enemy.mode="hunt";
  enemy.ambushCooldownUntil=now+randomMs(14000,20000);
  enemy.rushTarget={x:target.x,z:target.z};enemy.target={...enemy.rushTarget};enemy.targetId=target.id;enemy.memoryUntil=now+6000;
  enemy.attackAt=0;enemy.attackTargetId=null;
  announce(room,`${target.name}，拐角后有吸气声……别站在那条走廊上！`,now);
  return true;
}
function recoverEntity(enemy:Enemy,now:number,minMs=800,maxMs=1200) {
  enemy.motion="recover";enemy.motionUntil=now+randomMs(minMs,maxMs);
  enemy.rushTarget=null;enemy.attackAt=0;enemy.attackTargetId=null;
}
function beginWarning(room:Room,now:number) {
  const previous=room.director.eventId?room.director.eventKind:null;
  const kinds:Director["eventKind"][]=["power","whispers","stalker"];
  const kind=shuffled(kinds.filter(k=>k!==previous))[0];
  room.director={stage:"warning",eventId:room.director.eventId+1,eventKind:kind,stageUntil:now+randomMs(4000,7000),intensity:kind==="power"?.55:kind==="whispers"?.3:.45};
  sleepEntity(room);
  announce(room,kind==="power"?"灯在闪……电压正在下降。找好转角，先别冲刺。":kind==="whispers"?"墙后传来三声敲击。那不是你们中的任何人。": "远处有脚步，正在向这层靠近。保持安静，记住退路。",now);
}
function triggerDanger(room:Room,player:Player,now:number) {
  player.noiseUntil=Math.max(player.noiseUntil,now+9000);
  if(room.director.stage==="quiet"||room.director.stage==="recovery")beginWarning(room,now);
  else if(room.director.stage==="hunt")room.director.stageUntil=Math.min(now+35000,room.director.stageUntil+5000);
}
function advanceDirector(room:Room,now:number) {
  const d=room.director;
  if(now<d.stageUntil)return;
  // One transition per tick: a delayed request can never skip the warning window.
  if(d.stage==="quiet"||d.stage==="recovery") {beginWarning(room,now);return;}
  if(d.stage==="warning") {
    d.stage="blackout";d.stageUntil=now+randomMs(d.eventKind==="power"?3000:2000,d.eventKind==="power"?5000:4000);d.intensity=d.eventKind==="power"?1:d.eventKind==="whispers"?.72:.85;
    wakeEntity(room,now);
    announce(room,d.eventKind==="power"?"主电源断了。黑暗里，有东西醒了。":d.eventKind==="whispers"?"敲击声停了。现在，听你身后的脚步。":"它进来了。别沿直线走，转角能遮住它的视线。",now);return;
  }
  if(d.stage==="blackout") {
    d.stage="hunt";d.stageUntil=now+randomMs(20000,35000);d.intensity=d.eventKind==="power"?.95:d.eventKind==="whispers"?.6:.8;
    wakeEntity(room,now);return;
  }
  d.stage="recovery";d.stageUntil=now+randomMs(45000,70000);d.intensity=.1;sleepEntity(room);
  announce(room,"脚步渐渐远去。趁安静，把还没完成的任务做完。",now);
}
function dropFuse(room:Room,p:Player) {
  if(!p.carrying)return;
  const fuse=room.world.fuses.find(f=>f.id===p.carrying&&!f.used);
  if(fuse){fuse.takenBy=null;fuse.x=p.x;fuse.z=p.z;}
  p.carrying=null;
}
function approachFraction(from:Point,dx:number,dz:number,players:Player[]):number {
  // Stop the entity's own movement at a visible contact distance. This never
  // pushes a player or blocks their input, including walking into the entity.
  const radius=.58,lengthSquared=dx*dx+dz*dz;
  if(lengthSquared<1e-12)return 0;
  let fraction=1;
  for(const player of players) {
    const ox=from.x-player.x,oz=from.z-player.z;
    const dot=ox*dx+oz*dz,outside=ox*ox+oz*oz-radius*radius;
    if(outside<=1e-10) {
      // If a player stepped closer, the entity may move away but never burrow
      // farther into the camera while pursuing that player.
      if(dot<0)fraction=0;
      continue;
    }
    const discriminant=dot*dot-lengthSquared*outside;
    if(dot>=0||discriminant<=0)continue;
    const contact=(-dot-Math.sqrt(discriminant))/lengthSquared;
    if(contact>=0&&contact<fraction)fraction=contact;
  }
  return fraction;
}
function moveEnemy(room:Room,enemy:Enemy,target:Point,speed:number,elapsed:number,players:Player[]) {
  let remaining=speed*elapsed;
  const grid=room.world.grid;
  let route=path(grid,enemy,target);
  const center={x:Math.floor(enemy.x)+.5,z:Math.floor(enemy.z)+.5};
  const first=route[0];
  if(first&&distance(enemy,center)>.06&&Math.abs(first.x-enemy.x)>.1&&Math.abs(first.z-enemy.z)>.1)route=[center,...route];
  // Seeing through the inside edge of a bend does not mean a body fits along
  // that diagonal. Only shortcut when the entity's full collision radius fits.
  const directSteps=Math.max(1,Math.ceil(distance(enemy,target)/.06));
  let bodyClear=true;
  for(let i=1;i<=directSteps;i++)if(!canStand(grid,enemy.x+(target.x-enemy.x)*i/directSteps,enemy.z+(target.z-enemy.z)*i/directSteps,.15)){bodyClear=false;break;}
  if(bodyClear)route=[target];
  let cursor=0;
  while(remaining>.001&&cursor<route.length) {
    const next=route[cursor],d=distance(enemy,next);
    if(d<.025){cursor++;continue;}
    const step=Math.min(remaining,.06,d);
    let dx=(next.x-enemy.x)/d*step,dz=(next.z-enemy.z)/d*step;
    if(!canStand(grid,enemy.x+dx,enemy.z+dz,.15)) {
      if(canStand(grid,enemy.x+dx,enemy.z,.15))dz=0;
      else if(canStand(grid,enemy.x,enemy.z+dz,.15))dx=0;
      else break;
    }
    const fraction=approachFraction(enemy,dx,dz,players);
    enemy.x+=dx*fraction;enemy.z+=dz*fraction;
    enemy.yaw=Math.atan2(dz,dx);remaining-=step;
    if(fraction<1)break;
  }
}
export function advanceRoom(room:Room,now=Date.now()):void {
  upgradeRoom(room,now);
  if(room.phase!=="playing")return;
  const elapsed=clamp((now-room.lastTick)/1000,0,1);room.lastTick=now;
  for(const player of room.players) {
    if(player.noiseUntil<now)player.stamina=Math.min(100,player.stamina+elapsed*16);
    if(player.carrying&&(player.downed||player.escaped||now-player.lastSeen>=45000))dropFuse(room,player);
  }
  assessOutcome(room,now);if(room.phase!=="playing")return;
  const wasActive=room.world.enemies[0]?.active;
  advanceDirector(room,now);
  if(room.director.stage!=="blackout"&&room.director.stage!=="hunt")return;
  if(!room.world.enemies[0]?.active)wakeEntity(room,now);
  // The spawn snapshot itself always respects the five-cell unseen safety margin.
  if(!wasActive)return;
  const potential=standingPlayers(room,now),grid=room.world.grid;
  const floors=floorPoints(grid);
  for(const enemy of room.world.enemies) {
    if(!enemy.active)continue;
    if(enemy.motion==="windup") {
      if(now>=enemy.motionUntil) {
        if(!enemy.rushTarget||!potential.some(p=>p.id===enemy.cueTargetId))recoverEntity(enemy,now);
        else {enemy.motion="rush";enemy.motionUntil=now+randomMs(1100,1500);enemy.memoryUntil=now+6000;}
      }
      // Transitions start at this tick, never replay a delayed windup as motion.
      continue;
    }
    if(enemy.motion==="recover") {
      if(now>=enemy.motionUntil){enemy.motion=enemy.mode==="hunt"?"chase":"stalk";enemy.motionUntil=0;enemy.cueTargetId=null;}
      continue;
    }
    if(enemy.motion==="rush") {
      if(now>=enemy.motionUntil||!enemy.rushTarget){recoverEntity(enemy,now);continue;}
      // Rush toward the advertised snapshot, rather than steering the charge
      // into a retreating player. Routing and sampled wall collision stay active.
      moveEnemy(room,enemy,enemy.rushTarget,4.2,elapsed,potential);
    } else {
      if(prepareAmbush(room,enemy,now))continue;
      const sensed=potential.filter(p=>(distance(enemy,p)<8.5&&lineOfSight(grid,enemy,p))||(p.noiseUntil>now&&distance(enemy,p)<11));
      sensed.sort((a,b)=>distance(enemy,a)-distance(enemy,b));
      const sensedTarget=sensed[0];
      if(sensedTarget){enemy.target={x:sensedTarget.x,z:sensedTarget.z};enemy.targetId=sensedTarget.id;enemy.memoryUntil=now+6000;}
      const remembering=!!enemy.targetId&&now<enemy.memoryUntil&&potential.some(p=>p.id===enemy.targetId);
      enemy.mode=sensedTarget||remembering?"hunt":"patrol";
      enemy.motion=enemy.mode==="hunt"?"chase":"stalk";enemy.motionUntil=0;
      if(!sensedTarget&&!remembering) {
        enemy.targetId=null;
        if(distance(enemy,enemy.target)<.35||enemy.lastPathAt===0){enemy.patrol=(enemy.patrol+randomMs(17,53))%floors.length;enemy.target=floors[enemy.patrol];}
      }
      enemy.lastPathAt=now;
      const repaired=room.world.generators.filter(g=>g.active).length;
      moveEnemy(room,enemy,enemy.target,enemy.mode==="hunt"?2.7+repaired*.05:1.25,elapsed,potential);
    }
    const threatened=potential.filter(p=>distance(enemy,p)<2.4&&lineOfSight(grid,enemy,p)).sort((a,b)=>distance(enemy,a)-distance(enemy,b))[0];
    if(!threatened){enemy.attackAt=0;enemy.attackTargetId=null;continue;}
    if(enemy.attackTargetId!==threatened.id||!enemy.attackAt) {
      enemy.attackTargetId=threatened.id;enemy.attackAt=now+1100;
      announce(room,`${threatened.name}，它就在附近！转弯或冲刺，别停下！`,now);
    }
    if(now>=enemy.attackAt&&distance(enemy,threatened)<.65&&lineOfSight(grid,enemy,threatened)&&now>=threatened.lastHitUntil) {
      threatened.hp=Math.max(0,threatened.hp-1);threatened.lastHitUntil=now+2200;
      // Contact damage and the full-screen scare are separate: a player gets
      // at most one scare per director event, with a minimum twelve-second gap.
      if(threatened.lastScareEventId!==room.director.eventId&&(threatened.scareId===0||now-threatened.lastScareAt>=12000)) {
        threatened.scareUntil=now+750;threatened.scareId++;
        threatened.lastScareAt=now;threatened.lastScareEventId=room.director.eventId;
      }
      // Every hit, including ordinary pursuit, leaves an actual escape window.
      // A later tick must finish recovery before a fresh contact warning starts.
      recoverEntity(enemy,now,1200,1600);
      if(threatened.hp===0){threatened.downed=true;threatened.noiseUntil=0;threatened.moveCredit=0;dropFuse(room,threatened);announce(room,`${threatened.name} 倒下了！靠近互动救援，掉落的保险丝还在地上。`,now);}
      else announce(room,`${threatened.name} 被抓到了。趁它停顿，冲到转角！`,now);
    }
  }
  assessOutcome(room,now);
}
function movePlayer(room:Room,p:Player,input:unknown,now:number) {
  if(!input||typeof input!=="object")throw new GameError("移动数据不完整。");
  const data=input as GameInput;
  if(![data.x,data.z,data.yaw,data.seq].every(v=>typeof v==="number"&&Number.isFinite(v))||!Number.isSafeInteger(data.seq)||data.seq<0||typeof data.sprint!=="boolean")throw new GameError("移动数据不正确。");
  if(data.path!==undefined) {
    if(!Array.isArray(data.path)||data.path.length<1||data.path.length>12||data.path.some(point=>!point||typeof point!=="object"||![point.x,point.z].every(v=>typeof v==="number"&&Number.isFinite(v))||point.x<0||point.z<0||point.x>room.world.width||point.z>room.world.height))throw new GameError("移动路径不正确。");
    const tail=data.path[data.path.length-1];
    if(Math.abs(tail.x-data.x)>.001001||Math.abs(tail.z-data.z)>.001001)throw new GameError("移动路径终点不一致。");
  }
  if(data.seq<=p.seq)return;
  p.seq=data.seq;
  p.yaw=((data.yaw%(Math.PI*2))+Math.PI*2)%(Math.PI*2);
  if(p.downed||p.escaped){p.lastInput=now;p.moveCredit=0;return;}
  const dt=clamp((now-p.lastInput)/1000,0,2.5);p.lastInput=now;
  const sprint=data.sprint&&p.stamina>1;
  const speed=sprint?SPRINT_SPEED:WALK_SPEED;
  // Keep unused authoritative time across packet-arrival jitter. The bounded
  // credit cannot be replenished by sending more packets at the same time.
  const credit=Math.min(2.5,Math.max(0,p.moveCredit??0)+dt);
  let budget=speed*credit,moved=0;
  for(const point of data.path??[{x:data.x,z:data.z}]) {
    if(budget<=0)break;
    const dx=point.x-p.x,dz=point.z-p.z,requested=Math.hypot(dx,dz);
    const length=Math.min(requested,budget),ratio=requested?length/requested:0;
    const mx=dx*ratio,mz=dz*ratio,steps=Math.max(1,Math.ceil(length/.07));
    for(let i=0;i<steps;i++) {
      const sx=mx/steps,sz=mz/steps,oldX=p.x,oldZ=p.z;
      if(canStand(room.world.grid,p.x+sx,p.z+sz)){p.x+=sx;p.z+=sz;}
      else if(canStand(room.world.grid,p.x+sx,p.z)){p.x+=sx;}
      else if(canStand(room.world.grid,p.x,p.z+sz)){p.z+=sz;}
      moved+=Math.hypot(p.x-oldX,p.z-oldZ);
    }
    // Collision does not refund the requested travel budget for later waypoints.
    budget-=length;
    if(requested>length)break;
  }
  p.moveCredit=budget/speed;
  if(sprint&&moved>.015){p.stamina=Math.max(0,p.stamina-moved/speed*22);p.noiseUntil=now+700;}
}
function requireStanding(p:Player) {
  if(p.downed)throw new GameError("你倒下了，等队友靠近救援。",409);
  if(p.escaped)throw new GameError("你已逃出，等队友汇合。",409);
}
function near(room:Room,p:Player,point:Point) {return distance(p,point)<1.3&&lineOfSight(room.world.grid,p,point);}
function unlockKeycard(room:Room,now:number) {
  if(!room.world.generators.every(g=>g.active)||room.world.keycard)return;
  const points=shuffled(floorPoints(room.world.grid));
  const point=points.find(p=>distance(p,room.world.exit)>=4&&room.world.generators.every(g=>distance(p,g)>=3)&&room.players.every(other=>distance(p,other)>=3))??points.find(p=>distance(p,room.world.exit)>=3)!;
  room.world.keycard={...point,collected:false,available:true};
  room.mission={step:"keycard",hint:"电力已恢复。寻找新亮起的门禁卡，拿到后才能解锁出口。"};
  announce(room,"三台发电机已修复！某处的门禁终端亮起了，先去找门禁卡。",now);
}
function repair(room:Room,p:Player,choice:unknown,now:number) {
  requireStanding(p);
  if(typeof choice!=="number"||!Number.isInteger(choice)||choice<0||choice>2)throw new GameError("请选择面板上的 1、2 或 3 号开关。");
  const generator=room.world.generators.find(g=>!g.active&&near(room,p,g));
  if(!generator)throw new GameError("靠近尚未修复的发电机，再操作电路。",409);
  if(!generator.fuseInserted)throw new GameError("先找一枚保险丝，装入这台发电机。",409);
  if(generator.sequence[generator.progress]!==choice) {
    generator.progress=0;triggerDanger(room,p,now);
    announce(room,"电路接错了！按面板线索重新操作。巨响惊动了走廊里的东西……",now);return;
  }
  generator.progress++;
  if(generator.progress===3) {
    generator.active=true;p.noiseUntil=Math.max(p.noiseUntil,now+5000);
    const count=room.world.generators.filter(g=>g.active).length;
    announce(room,`${p.name} 修好了发电机（${count}/3）。寻找下一枚保险丝。`,now);
    unlockKeycard(room,now);
  } else announce(room,`电路已接通 ${generator.progress}/3。继续按标记的顺序操作。`,now);
}
function interact(room:Room,p:Player,now:number) {
  requireStanding(p);
  const nearby=room.players.find(other=>other.id!==p.id&&other.downed&&near(room,p,other));
  if(nearby){nearby.downed=false;nearby.hp=2;nearby.moveCredit=0;nearby.lastInput=now;nearby.lastHitUntil=now+6000;nearby.lastSeen=now;announce(room,`${p.name} 扶起了 ${nearby.name}。一起走。`,now);return;}
  // A dropped fuse can share a generator's interaction radius. Empty-handed
  // teammates must be able to recover it before the generator asks for a fuse.
  const fuse=room.world.fuses.find(f=>!f.used&&!f.takenBy&&near(room,p,f));
  if(fuse&&!p.carrying) {
    p.carrying=fuse.id;fuse.takenBy=p.id;
    if(room.firstFuseAt===null){room.firstFuseAt=now;if(room.director.stage==="quiet")room.director.stageUntil=Math.min(room.director.stageUntil,now+randomMs(10000,20000));}
    announce(room,`${p.name} 找到了一枚保险丝。把它带到未修复的发电机。`,now);return;
  }
  const generator=room.world.generators.find(g=>!g.active&&near(room,p,g));
  if(generator) {
    if(generator.fuseInserted){announce(room,"保险丝已就位。按面板显示的顺序，依次点击三个电路开关。",now);return;}
    const fuse=room.world.fuses.find(f=>f.id===p.carrying&&!f.used&&f.takenBy===p.id);
    if(!fuse)throw new GameError("这台发电机缺少保险丝。先在走廊里找到一枚。",409);
    fuse.used=true;fuse.takenBy=null;p.carrying=null;generator.fuseInserted=true;generator.progress=0;
    announce(room,`${p.name} 装好了保险丝。读取面板线索，按顺序接通电路。`,now);return;
  }
  if(fuse&&p.carrying)throw new GameError("每人只能携带一枚保险丝。先装入一台发电机。",409);
  const keycard=room.world.keycard;
  if(keycard?.available&&!keycard.collected&&near(room,p,keycard)) {
    keycard.collected=true;keycard.available=false;room.mission={step:"escape",hint:"门禁卡已取得。所有人前往绿色出口，靠近后互动撤离。"};
    announce(room,`${p.name} 取得了门禁卡！出口已授权，全员撤离！`,now);return;
  }
  if(near(room,p,room.world.exit)) {
    if(room.world.generators.some(g=>!g.active))throw new GameError("出口没有电。先装入保险丝并修复三台发电机。",409);
    if(!keycard?.collected)throw new GameError("门禁仍然锁着。先找到新出现的门禁卡。",409);
    dropFuse(room,p);p.escaped=true;p.noiseUntil=0;p.moveCredit=0;announce(room,`${p.name} 逃出了后室！其他人跟上。`,now);assessOutcome(room,now);return;
  }
  throw new GameError("靠近保险丝、发电机、门禁卡、出口或倒下的队友，再按互动。",409);
}
export function applyAction(room:Room,token:unknown,request:GameRequest,now=Date.now()):void {
  const p=touchPlayer(room,token,now);
  // Input describes movement that happened before this request reached us.
  // Validate and apply that movement before contact damage, so a lawful retreat
  // is not hit at its stale position. Expired rounds still advance/finish first.
  if(request.action==="input"&&room.phase==="playing"&&now<room.deadline) {
    movePlayer(room,p,request.input,now);
    advanceRoom(room,now);
    return;
  }
  advanceRoom(room,now);
  const host=()=>{if(room.hostId!==p.id)throw new GameError("这个操作需要房主来完成。",403);};
  switch(request.action) {
    case "ready":
      if(room.phase!=="lobby")throw new GameError("已经进入游戏了。",409);
      if(typeof request.ready!=="boolean")throw new GameError("请选择准备状态。");
      p.ready=request.ready;break;
    case "start":
      host();if(room.phase!=="lobby")throw new GameError("这一局已经开始。",409);
      if(room.players.some(other=>other.id!==p.id&&!other.ready))throw new GameError("还有室友没有准备好。",409);
      start(room,now);break;
    case "input":
      if(room.phase==="playing")movePlayer(room,p,request.input,now);
      break;
    case "interact":
      if(room.phase!=="playing")throw new GameError("当前不在游戏中。",409);
      interact(room,p,now);break;
    case "repair":
      if(room.phase!=="playing")throw new GameError("当前不在游戏中。",409);
      repair(room,p,request.choice,now);break;
    case "restart":
      host();if(room.phase!=="won"&&room.phase!=="lost")throw new GameError("先完成当前这局。",409);
      room.phase="lobby";resetObjectives(room,now);
      announce(room,"新的走廊出现了。准备好，再一起进去。",now);break;
    case "leave":
      dropFuse(room,p);
      room.players=room.players.filter(other=>other.id!==p.id);
      if(room.hostId===p.id)room.hostId=room.players[0]?.id??"";
      if(!room.players.length)room.expiresAt=now;
      else {announce(room,`${p.name} 离开了房间。`,now);assessOutcome(room,now);}
      break;
    default:throw new GameError("不支持这个操作。");
  }
}
export function publicRoom(room:Room,token:string,now=Date.now()):PublicRoom {
  const own=authenticate(room,token);
  return {code:room.code,phase:room.phase,hostId:room.hostId,ownId:own.id,serverNow:now,deadline:room.deadline,
    players:room.players.map(({token:_token,lastSeen,lastInput:_lastInput,noiseUntil:_noiseUntil,moveCredit:_moveCredit,lastScareAt:_lastScareAt,lastScareEventId:_lastScareEventId,...p})=>({...p,stamina:Math.round(p.stamina),connected:now-lastSeen<15000})),
    world:{...room.world,enemies:room.world.enemies.map(enemy=>{
      initializeMotion(enemy,now);
      const {id,x,z,yaw,mode,active,motion,motionUntil,cueId,cueTargetId}=enemy;
      return {id,x,z,yaw,mode,active,motion,motionUntil,cueId,cueTargetId};
    })},
    event:room.event,director:room.director,mission:room.mission,stats:{activated:room.world.generators.filter(g=>g.active).length,total:3,escaped:room.players.filter(p=>p.escaped).length,totalPlayers:room.players.length,remainingSeconds:room.phase==="lobby"?ROUND_MS/1000:Math.max(0,Math.ceil((room.deadline-now)/1000))}};
}
