export type Phase = "lobby" | "playing" | "won" | "lost";
export type Point = { x: number; z: number };
export type GameInput = Point & { yaw: number; sprint: boolean; seq: number };
export type Generator = Point & { id: string; active: boolean };
export type PublicEnemy = Point & { id: string; yaw: number; mode: "patrol" | "hunt" };
export type PublicPlayer = Point & {
  id: string; name: string; color: number; ready: boolean; yaw: number;
  hp: number; stamina: number; downed: boolean; escaped: boolean;
  connected: boolean; seq: number; lastHitUntil: number;
};
export type PublicWorld = {
  grid: string[]; width: number; height: number; spawn: Point; exit: Point;
  generators: Generator[]; enemies: PublicEnemy[]; requiredGenerators: number;
};
export type PublicRoom = {
  code: string; phase: Phase; hostId: string; ownId: string; serverNow: number;
  deadline: number; players: PublicPlayer[]; world: PublicWorld;
  event: { text: string; until: number };
  stats: { activated: number; total: number; escaped: number; totalPlayers: number; remainingSeconds: number };
};
export type Player = Omit<PublicPlayer, "connected"> & {
  token: string; lastSeen: number; lastInput: number; noiseUntil: number;
};
type Enemy = PublicEnemy & { patrol: number; target: Point; lastPathAt: number };
export type Room = {
  code: string; phase: Phase; hostId: string; players: Player[];
  createdAt: number; expiresAt: number; deadline: number; lastTick: number;
  world: Omit<PublicWorld, "enemies"> & { enemies: Enemy[] };
  event: { text: string; until: number }; startedAt: number;
};
export type GameRequest = {
  action?: string; code?: string; token?: string; name?: string;
  ready?: boolean; input?: GameInput;
};
export class GameError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export const WALK_SPEED = 2.1;
export const SPRINT_SPEED = 3.4;
export const PLAYER_RADIUS = 0.18;
export const ROUND_MS = 7 * 60 * 1000;
const SIZE = 21;
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const cellKey = (p: Point) => `${Math.floor(p.x)},${Math.floor(p.z)}`;
const DIRECTIONS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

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
      generators.push({...candidates[0].p,id:`generator-${generators.length+1}`,active:false});
    }
  }
  const enemyPoints=distant.filter(({p})=>distance(p,spawn)>12).map(({p})=>p);
  const enemies:Enemy[]=[0,1].map((i)=>{
    const p=enemyPoints[Math.min(enemyPoints.length-1,i*Math.floor(enemyPoints.length/2))]??exit;
    return {...p,id:`entity-${i+1}`,yaw:0,mode:"patrol",patrol:i*17,target:{...p},lastPathAt:0};
  });
  return {grid,width:SIZE,height:SIZE,spawn,exit,generators,enemies,requiredGenerators:3};
}
function makePlayer(name: string, color: number, spawn: Point, now: number, yaw: number): Player {
  return {id:crypto.randomUUID(),token:crypto.randomUUID(),name,color,ready:false,
    ...spawn,yaw,hp:3,stamina:100,downed:false,escaped:false,seq:0,
    lastHitUntil:now+8000,lastSeen:now,lastInput:now,noiseUntil:0};
}
export function createRoom(code:string,name:string,now=Date.now()):{room:Room;token:string} {
  const world=makeWorld(),player=makePlayer(normalizeName(name),0,world.spawn,now,initialViewYaw(world.grid,world.spawn));
  const room:Room={code,phase:"lobby",hostId:player.id,players:[player],createdAt:now,
    expiresAt:now+6*60*60*1000,deadline:0,lastTick:now,startedAt:0,world,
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
function start(room:Room,now:number) {
  room.phase="playing";room.startedAt=now;room.lastTick=now;room.deadline=now+ROUND_MS;
  const offsets=[[-.45,-.45],[.45,-.45],[-.45,.45],[.45,.45]];
  room.players.forEach((p,i)=>{
    p.x=room.world.spawn.x+offsets[i][0];p.z=room.world.spawn.z+offsets[i][1];
    p.yaw=initialViewYaw(room.world.grid,p);p.hp=3;p.stamina=100;p.downed=false;p.escaped=false;
    p.lastInput=now;p.lastSeen=now;p.lastHitUntil=now+8000;p.noiseUntil=0;p.seq=0;
  });
  announce(room,"找到三台发电机，再到出口集合。奔跑会引来它。",now);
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
export function advanceRoom(room:Room,now=Date.now()):void {
  if(room.phase!=="playing")return;
  const elapsed=clamp((now-room.lastTick)/1000,0,1);room.lastTick=now;
  for(const player of room.players) {
    // Recovery depends on elapsed simulation time; sprint drainage is applied on movement.
    if(player.noiseUntil<now)player.stamina=Math.min(100,player.stamina+elapsed*16);
  }
  if(now<room.startedAt+8000){assessOutcome(room,now);return;}
  const awake=room.world.generators.filter(g=>g.active).length;
  const floors:Point[]=[];
  for(let z=1;z<SIZE-1;z++)for(let x=1;x<SIZE-1;x++)if(room.world.grid[z][x]===".")floors.push({x:x+.5,z:z+.5});
  for(const enemy of room.world.enemies) {
    const potential=room.players.filter(p=>!p.downed&&!p.escaped&&now-p.lastSeen<45000);
    const sensed=potential.filter(p=>(distance(enemy,p)<7&&lineOfSight(room.world.grid,enemy,p))||(p.noiseUntil>now&&distance(enemy,p)<10));
    sensed.sort((a,b)=>distance(enemy,a)-distance(enemy,b));
    const target=sensed[0];
    enemy.mode=target?"hunt":"patrol";
    if(target){enemy.target={x:target.x,z:target.z};}
    else if(distance(enemy,enemy.target)<.3||enemy.lastPathAt===0) {
      enemy.patrol=(enemy.patrol+43)%floors.length;
      enemy.target=floors[enemy.patrol];
    }
    enemy.lastPathAt=now;
    const waypoints=path(room.world.grid,enemy,enemy.target);
    // First centre the entity in its own cell before turning into a different corridor.
    const center={x:Math.floor(enemy.x)+.5,z:Math.floor(enemy.z)+.5};
    let next=waypoints[0]??enemy.target;
    if(distance(enemy,center)>.06&&Math.abs(next.x-enemy.x)>.1&&Math.abs(next.z-enemy.z)>.1)next=center;
    if(target&&lineOfSight(room.world.grid,enemy,target))next=target;
    const speed=(target?1.15:.65)+awake*.1;
    let remaining=speed*elapsed;
    // Small samples prevent entities tunnelling through corners.
    while(remaining>.001) {
      const d=distance(enemy,next);if(d<.02)break;
      const step=Math.min(remaining,.06,d),dx=(next.x-enemy.x)/d*step,dz=(next.z-enemy.z)/d*step;
      if(canStand(room.world.grid,enemy.x+dx,enemy.z+dz,.15)){enemy.x+=dx;enemy.z+=dz;}
      else if(canStand(room.world.grid,enemy.x+dx,enemy.z,.15))enemy.x+=dx;
      else if(canStand(room.world.grid,enemy.x,enemy.z+dz,.15))enemy.z+=dz;
      else break;
      enemy.yaw=Math.atan2(dz,dx);remaining-=step;
    }
    for(const p of potential) {
      if(distance(enemy,p)<.6&&lineOfSight(room.world.grid,enemy,p)&&now>=p.lastHitUntil) {
        p.hp=Math.max(0,p.hp-1);p.lastHitUntil=now+1600;
        if(p.hp===0){p.downed=true;p.noiseUntil=0;announce(room,`${p.name} 倒下了！靠近后互动，可以扶起队友。`,now);}
        else announce(room,`${p.name} 被发现了。转弯，甩开它！`,now);
      }
    }
  }
  assessOutcome(room,now);
}
function movePlayer(room:Room,p:Player,input:unknown,now:number) {
  if(!input||typeof input!=="object")throw new GameError("移动数据不完整。");
  const data=input as GameInput;
  if(![data.x,data.z,data.yaw,data.seq].every(v=>typeof v==="number"&&Number.isFinite(v))||!Number.isSafeInteger(data.seq)||data.seq<0||typeof data.sprint!=="boolean")throw new GameError("移动数据不正确。");
  if(data.seq<=p.seq)return;
  p.seq=data.seq;
  p.yaw=((data.yaw%(Math.PI*2))+Math.PI*2)%(Math.PI*2);
  if(p.downed||p.escaped){p.lastInput=now;return;}
  const dt=clamp((now-p.lastInput)/1000,0,1.0);p.lastInput=now;
  const sprint=data.sprint&&p.stamina>1;
  const allowance=(sprint?SPRINT_SPEED:WALK_SPEED)*dt;
  const dx=data.x-p.x,dz=data.z-p.z,requested=Math.hypot(dx,dz);
  const ratio=requested>allowance?allowance/requested:1;
  const mx=dx*ratio,mz=dz*ratio,steps=Math.max(1,Math.ceil(Math.hypot(mx,mz)/.07));
  const origin={x:p.x,z:p.z};
  for(let i=0;i<steps;i++) {
    const sx=mx/steps,sz=mz/steps;
    if(canStand(room.world.grid,p.x+sx,p.z+sz)){p.x+=sx;p.z+=sz;}
    else if(canStand(room.world.grid,p.x+sx,p.z))p.x+=sx;
    else if(canStand(room.world.grid,p.x,p.z+sz))p.z+=sz;
  }
  if(sprint&&distance(origin,p)>.015){p.stamina=Math.max(0,p.stamina-dt*22);p.noiseUntil=now+700;}
}
function interact(room:Room,p:Player,now:number) {
  if(p.downed)throw new GameError("你倒下了，等队友靠近救援。",409);
  if(p.escaped)throw new GameError("你已逃出，等队友汇合。",409);
  const nearby=room.players.find(other=>other.id!==p.id&&other.downed&&distance(p,other)<1.3&&lineOfSight(room.world.grid,p,other));
  if(nearby){nearby.downed=false;nearby.hp=2;nearby.lastHitUntil=now+6000;nearby.lastSeen=now;announce(room,`${p.name} 扶起了 ${nearby.name}。一起走。`,now);return;}
  const generator=room.world.generators.find(g=>!g.active&&distance(p,g)<1.3&&lineOfSight(room.world.grid,p,g));
  if(generator){generator.active=true;const count=room.world.generators.filter(g=>g.active).length;announce(room,count===3?"三台发电机已启动！出口打开了，去找绿色灯光。":`${p.name} 启动了发电机（${count}/3）。它们听见了。`,now);return;}
  if(distance(p,room.world.exit)<1.3&&lineOfSight(room.world.grid,p,room.world.exit)) {
    if(room.world.generators.some(g=>!g.active))throw new GameError("出口没有电。先启动三台发电机。",409);
    p.escaped=true;p.noiseUntil=0;announce(room,`${p.name} 逃出了后室！其他人跟上。`,now);assessOutcome(room,now);return;
  }
  throw new GameError("靠近发电机、出口或倒下的队友，再按互动。",409);
}
export function applyAction(room:Room,token:unknown,request:GameRequest,now=Date.now()):void {
  const p=touchPlayer(room,token,now);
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
    case "restart":
      host();if(room.phase!=="won"&&room.phase!=="lost")throw new GameError("先完成当前这局。",409);
      room.phase="lobby";room.world=makeWorld();room.deadline=0;room.startedAt=0;
      for(const other of room.players){other.ready=false;other.hp=3;other.downed=false;other.escaped=false;other.stamina=100;other.seq=0;other.x=room.world.spawn.x;other.z=room.world.spawn.z;other.yaw=initialViewYaw(room.world.grid,other);}
      announce(room,"新的走廊出现了。准备好，再一起进去。",now);break;
    case "leave":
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
    players:room.players.map(({token:_token,lastSeen,lastInput:_lastInput,noiseUntil:_noiseUntil,...p})=>({...p,stamina:Math.round(p.stamina),connected:now-lastSeen<15000})),
    world:{...room.world,enemies:room.world.enemies.map(({patrol:_patrol,target:_target,lastPathAt:_lastPathAt,...enemy})=>enemy)},
    event:room.event,stats:{activated:room.world.generators.filter(g=>g.active).length,total:3,escaped:room.players.filter(p=>p.escaped).length,totalPlayers:room.players.length,remainingSeconds:room.phase==="lobby"?420:Math.max(0,Math.ceil((room.deadline-now)/1000))}};
}
