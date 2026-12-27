import assert from 'node:assert/strict';
import { createRoom, joinRoom, applyAction, advanceRoom, publicRoom, canStand, touchPlayer, ROUND_MS } from '../lib/game.ts';

const now=1_000_000;
function setup(names=['A']) {
  const {room,token}=createRoom('ABCDEF',names[0],now); const tokens=[token];
  for(const name of names.slice(1))tokens.push(joinRoom(room,name,now));
  for(const token of tokens.slice(1))applyAction(room,token,{action:'ready',ready:true},now);
  applyAction(room,token,{action:'start'},now);
  return {room,tokens};
}
const position=(player,point)=>{player.x=point.x;player.z=point.z;};
const step=(room,time)=>{for(const p of room.players)p.lastSeen=time;advanceRoom(room,time);};
const openGrid=()=>Array.from({length:21},(_,z)=>Array.from({length:21},(_,x)=>z===0||z===20||x===0||x===20?'#':'.').join(''));
function reachable(grid,start) {
  const key=(x,z)=>`${x},${z}`, queue=[[Math.floor(start.x),Math.floor(start.z)]], seen=new Set([key(...queue[0])]);
  for(let i=0;i<queue.length;i++)for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
    const [x,z]=queue[i],nx=x+dx,nz=z+dz,k=key(nx,nz);
    if(grid[nz]?.[nx]==='.'&&!seen.has(k)){seen.add(k);queue.push([nx,nz]);}
  }
  return seen;
}
function visible(grid,a,b) {
  const n=Math.max(1,Math.ceil(Math.hypot(a.x-b.x,a.z-b.z)*8));
  for(let i=1;i<=n;i++)if(grid[Math.floor(a.z+(b.z-a.z)*i/n)]?.[Math.floor(a.x+(b.x-a.x)*i/n)]!=='.')return false;
  return true;
}
function solve(room,token,player,generator,time) {
  position(player,generator);
  applyAction(room,token,{action:'interact'},time);
  assert(generator.fuseInserted&&!generator.active);
  for(const choice of generator.sequence)applyAction(room,token,{action:'repair',choice},time+=10);
  assert.equal(generator.progress,3);assert(generator.active);
  return time;
}

const sequences=new Set(),locations=new Set(),quietDurations=new Set(),kinds=new Set();
for(let i=0;i<35;i++) {
  const {room,tokens}=setup(['A','B','C','D']),w=room.world,seen=reachable(w.grid,w.spawn);
  assert.equal(w.generators.length,3);assert.equal(w.enemies.length,1);assert.equal(w.fuses.length,3);assert.equal(w.keycard,null);
  assert.equal(w.enemies[0].active,false);assert.equal(w.enemies[0].mode,'dormant');
  assert.equal(w.grid.length,21);assert(w.grid.every(row=>row.length===21));
  for(const point of [w.exit,...w.generators,...w.enemies,...w.fuses]) {
    assert(seen.has(`${Math.floor(point.x)},${Math.floor(point.z)}`),'every objective/entity reachable');
    assert(canStand(w.grid,point.x,point.z),'every objective on safe floor');
  }
  assert.equal(new Set(w.fuses.map(f=>`${f.x}:${f.z}`)).size,3);
  for(const g of w.generators){assert.deepEqual([...g.sequence].sort(),[0,1,2]);assert.equal(g.progress,0);assert.equal(g.fuseInserted,false);sequences.add(g.sequence.join(''));}
  locations.add(w.fuses.map(f=>`${f.x}:${f.z}`).join('|'));
  const quiet=room.director.stageUntil-now;quietDurations.add(quiet);assert(quiet>=35000&&quiet<=55000);
  assert.equal(room.deadline-now,600000);assert.equal(ROUND_MS,600000);assert.equal(room.mission.step,'fuses');
  step(room,room.director.stageUntil-1);assert.equal(room.director.stage,'quiet');assert.equal(room.players[0].hp,3);
  let time=room.director.stageUntil;
  step(room,time);assert.equal(room.director.stage,'warning');assert(room.director.stageUntil-time>=4000&&room.director.stageUntil-time<=7000);assert.equal(w.enemies[0].active,false);
  kinds.add(room.director.eventKind);const priorKind=room.director.eventKind;
  time=room.director.stageUntil;step(room,time);assert.equal(room.director.stage,'blackout');
  assert(room.director.stageUntil-time>=2000&&room.director.stageUntil-time<=5000);
  const e=w.enemies[0];assert(e.active,'maze provides a hidden spawn');
  assert(room.players.every(p=>Math.hypot(p.x-e.x,p.z-e.z)>=5&&!visible(w.grid,p,e)),'entity materializes unseen and at least five cells away');
  time=room.director.stageUntil;step(room,time);assert.equal(room.director.stage,'hunt');assert(room.director.stageUntil-time>=20000&&room.director.stageUntil-time<=35000);
  time=room.director.stageUntil;step(room,time);assert.equal(room.director.stage,'recovery');assert.equal(e.active,false);assert.equal(e.mode,'dormant');assert(room.director.stageUntil-time>=45000&&room.director.stageUntil-time<=70000);
  time=room.director.stageUntil;step(room,time);assert.equal(room.director.stage,'warning');assert.notEqual(room.director.eventKind,priorKind,'consecutive events vary');
  const projected=publicRoom(room,tokens[0],time);assert(!JSON.stringify(projected).includes(tokens[1]));
  assert(!('targetId' in projected.world.enemies[0]));assert(!('memoryUntil' in projected.world.enemies[0]));
}
assert(sequences.size>1&&locations.size>1&&quietDurations.size>1&&kinds.size===3,'puzzles, positions, timing and event kinds vary');

{
  const {room,tokens}=setup(),p=room.players[0],first=room.world.fuses[0];
  position(p,first);applyAction(room,tokens[0],{action:'interact'},now+500);
  assert.equal(p.carrying,first.id);assert.equal(first.takenBy,p.id);
  const wait=room.director.stageUntil-(now+500);assert(wait>=10000&&wait<=20000,'first pickup shortens quiet interval');
  position(p,room.world.fuses[1]);assert.throws(()=>applyAction(room,tokens[0],{action:'interact'},now+600),/只能携带/);
  const gen=room.world.generators[0];position(p,gen);
  assert.throws(()=>applyAction(room,tokens[0],{action:'repair',choice:0},now+610),/保险丝/);
  applyAction(room,tokens[0],{action:'interact'},now+620);assert.equal(p.carrying,null);assert(first.used);assert.equal(first.takenBy,null);
  assert.throws(()=>applyAction(room,tokens[0],{action:'repair',choice:3},now+630),/开关/);
  applyAction(room,tokens[0],{action:'repair',choice:gen.sequence[0]},now+640);assert.equal(gen.progress,1);
  applyAction(room,tokens[0],{action:'repair',choice:gen.sequence[0]},now+650);assert.equal(gen.progress,0);assert(!gen.active);assert.equal(room.director.stage,'warning');assert.equal(p.hp,3,'mistake triggers danger, never remote damage');
  for(const choice of gen.sequence)applyAction(room,tokens[0],{action:'repair',choice},now+700);
  assert(gen.active);assert.equal(room.world.keycard,null);
  let time=now+800;
  for(let i=1;i<3;i++){position(p,room.world.fuses[i]);applyAction(room,tokens[0],{action:'interact'},time);time=solve(room,tokens[0],p,room.world.generators[i],time+10);}
  assert.equal(room.mission.step,'keycard');assert(room.world.keycard?.available);assert(canStand(room.world.grid,room.world.keycard.x,room.world.keycard.z));
  position(p,room.world.exit);assert.throws(()=>applyAction(room,tokens[0],{action:'interact'},time+50),/门禁卡/);
  position(p,room.world.keycard);applyAction(room,tokens[0],{action:'interact'},time+60);assert.equal(room.mission.step,'escape');assert(room.world.keycard.collected);assert(!room.world.keycard.available);
  position(p,room.world.exit);applyAction(room,tokens[0],{action:'interact'},time+70);assert(p.escaped);assert.equal(room.phase,'won','one player can complete every objective');
}

{
  const {room,tokens}=setup(['A','B','C','D']),[a,b,c]=room.players;
  position(a,room.world.fuses[0]);position(b,room.world.fuses[0]);
  applyAction(room,tokens[0],{action:'interact'},now+10);
  assert.throws(()=>applyAction(room,tokens[1],{action:'interact'},now+20));
  assert.equal(a.carrying,room.world.fuses[0].id);assert.equal(b.carrying,null);
  position(b,room.world.fuses[1]);position(c,room.world.fuses[2]);applyAction(room,tokens[1],{action:'interact'},now+30);applyAction(room,tokens[2],{action:'interact'},now+40);
  assert.equal(room.players.filter(p=>p.carrying).length,3,'teammates split resources');
  const dropped=room.world.fuses[1];applyAction(room,tokens[1],{action:'leave'},now+50);assert.equal(dropped.takenBy,null);assert(!dropped.used);
  const d=room.players.find(p=>p.name==='D');position(d,dropped);applyAction(room,tokens[3],{action:'interact'},now+60);assert.equal(d.carrying,dropped.id);
  c.downed=true;c.hp=0;step(room,now+70);assert.equal(c.carrying,null);assert.equal(room.world.fuses[2].takenBy,null,'downed carrier drops fuse');
  position(a,{x:2.2,z:2.5});position(c,{x:2.7,z:2.5});applyAction(room,tokens[0],{action:'interact'},now+80);assert(!c.downed);assert.equal(c.hp,2);assert.equal(c.lastHitUntil,now+6080);
}

{
  const {room,tokens}=setup(['A','B']),[rescuer,carrier]=room.players,gen=room.world.generators[0],fuse=room.world.fuses[0];
  position(carrier,fuse);applyAction(room,tokens[1],{action:'interact'},now+10);
  position(carrier,gen);position(rescuer,gen);carrier.downed=true;carrier.hp=0;step(room,now+20);
  assert.equal(fuse.takenBy,null);assert.equal(carrier.carrying,null);
  applyAction(room,tokens[0],{action:'interact'},now+30);assert(!carrier.downed,'rescue remains first priority');
  applyAction(room,tokens[0],{action:'interact'},now+40);assert.equal(rescuer.carrying,fuse.id,'recover dropped fuse beside an empty generator');
  position(room.world.fuses[1],gen);
  applyAction(room,tokens[0],{action:'interact'},now+50);assert(gen.fuseInserted);assert(fuse.used);assert.equal(rescuer.carrying,null);
  assert.equal(room.world.fuses[1].takenBy,null,'another loose fuse does not block inserting the carried fuse');
}

{
  const {room,tokens}=setup(['A','B']);const offline=room.players[1];position(offline,room.world.fuses[0]);applyAction(room,tokens[1],{action:'interact'},now+10);
  room.players[0].lastSeen=now+46000;advanceRoom(room,now+46000);assert.equal(offline.carrying,null);assert.equal(room.world.fuses[0].takenBy,null,'offline member cannot strand a required fuse');
}

{
  const {room,tokens}=setup();const p=room.players[0],start={x:p.x,z:p.z};
  applyAction(room,tokens[0],{action:'input',input:{x:1000,z:1000,yaw:0,sprint:false,seq:1}},now+400);
  assert(Math.hypot(p.x-start.x,p.z-start.z)<=2.1*.4+1e-7,'speed cap rejects teleports');
  const before={x:p.x,z:p.z};applyAction(room,tokens[0],{action:'input',input:{x:0,z:0,yaw:0,sprint:false,seq:1}},now+800);assert.deepEqual({x:p.x,z:p.z},before);
  assert.throws(()=>applyAction(room,tokens[0],{action:'input',input:{x:NaN,z:0,yaw:0,sprint:false,seq:2}},now+900));
  const packetStart={x:p.x,z:p.z};for(let i=2;i<100;i++)applyAction(room,tokens[0],{action:'input',input:{x:100,z:100,yaw:0,sprint:false,seq:i}},now+900);
  assert(Math.hypot(p.x-packetStart.x,p.z-packetStart.z)<1.051,'same-time spam cannot bypass speed cap');
}
{
  const {room,tokens}=setup(),p=room.players[0];room.world.grid=openGrid();position(p,{x:2.5,z:2.5});
  applyAction(room,tokens[0],{action:'input',input:{x:5.65,z:2.5,yaw:0,sprint:false,seq:1}},now+1500);
  assert(Math.abs(p.x-5.65)<1e-6,'1.5 second network interval preserves lawful walking');
  const at={x:p.x,z:p.z};applyAction(room,tokens[0],{action:'input',input:{x:15,z:2.5,yaw:0,sprint:false,seq:2}},now+1500);assert.deepEqual({x:p.x,z:p.z},at);
  for(const path of [[],Array(13).fill({x:6,z:2.5}),[{x:Infinity,z:2.5}],[{x:-1,z:2.5}],[{x:8,z:2.5}]])assert.throws(()=>applyAction(room,tokens[0],{action:'input',input:{x:6,z:2.5,yaw:0,sprint:false,seq:3,path}},now+1600),/路径/);
  p.lastInput=now+1700;p.stamina=50;applyAction(room,tokens[0],{action:'input',input:{x:p.x,z:p.z,yaw:0,sprint:true,seq:3}},now+1800);assert(p.stamina>=50,'stationary sprint does not consume stamina');
}
{
  const {room,tokens}=setup(),p=room.players[0];
  room.world.grid=Array.from({length:21},(_,z)=>Array.from({length:21},(_,x)=>((z===2&&x>=2&&x<=5)||(x===5&&z>=2&&z<=5))?'.':'#').join(''));
  position(p,{x:2.5,z:2.5});
  const path=[{x:5.5,z:2.5},{x:5.5,z:4.5}];
  applyAction(room,tokens[0],{action:'input',input:{x:5.5,z:4.5,yaw:Math.PI/2,sprint:false,seq:1,path}},now+2500);
  assert(Math.hypot(p.x-5.5,p.z-4.5)<1e-6,'L-shaped route follows the corner instead of cutting through its wall');
}
{
  const {room,tokens}=setup(),p=room.players[0];
  room.world.grid=Array.from({length:21},(_,z)=>Array.from({length:21},(_,x)=>(z===0||z===20||x===0||x===20||x===3)?'#':'.').join(''));position(p,{x:2.5,z:2.5});
  applyAction(room,tokens[0],{action:'input',input:{x:2.5,z:5.5,yaw:0,sprint:false,seq:1,path:[{x:4.5,z:2.5},{x:2.5,z:5.5}]}},now+1500);
  assert(p.x<=3-.18);assert(p.z<4,'blocked requested distance is still charged before later waypoints');
  assert(canStand(room.world.grid,p.x,p.z));
  Object.assign(room.world.generators[0],{x:3.5,z:2.5});position(p,{x:2.7,z:2.5});
  assert.throws(()=>applyAction(room,tokens[0],{action:'interact'},now+1600),/靠近/);
  assert.throws(()=>applyAction(room,tokens[0],{action:'repair',choice:0},now+1700),/靠近/,'cannot repair through a wall');
}

{
  const {room,tokens}=setup(),p=room.players[0],e=room.world.enemies[0],time=now+10000;
  room.world.grid=openGrid();position(p,{x:5.5,z:5.5});position(e,{x:5.6,z:5.5});
  Object.assign(p,{lastInput:time-1000,lastSeen:time,lastHitUntil:0});
  Object.assign(e,{active:true,mode:'hunt',attackAt:time-1,attackTargetId:p.id});
  room.director.stage='hunt';room.director.stageUntil=time+30000;room.lastTick=time;
  applyAction(room,tokens[0],{action:'input',input:{x:8.5,z:5.5,path:[{x:8.5,z:5.5}],seq:1,sprint:true,yaw:0}},time);
  assert(Math.abs(p.x-8.5)<1e-6);assert(Math.hypot(p.x-e.x,p.z-e.z)>2.8);
  assert.equal(p.hp,3,'accepted retreat is applied before contact damage at the stale position');assert.equal(p.scareId,0);

  position(p,{x:5.5,z:5.5});position(e,{x:5.6,z:5.5});room.lastTick=time-1000;
  e.attackAt=time-1;e.attackTargetId=p.id;const priorSeq=p.seq,priorInput=p.lastInput;
  assert.throws(()=>applyAction(room,tokens[0],{action:'input',input:{x:NaN,z:5.5,seq:2,sprint:true,yaw:0}},time));
  assert.equal(p.seq,priorSeq);assert.equal(p.lastInput,priorInput);assert.equal(room.lastTick,time-1000);
  assert.equal(e.x,5.6);assert.equal(p.hp,3,'invalid input neither advances AI nor commits movement state');

  room.deadline=time;
  applyAction(room,tokens[0],{action:'input',input:{x:8.5,z:5.5,seq:2,sprint:true,yaw:0}},time);
  assert.equal(room.phase,'lost','input cannot bypass the exact round deadline');assert.equal(p.x,5.5);assert.equal(p.seq,priorSeq);
}
{
  const {room}=setup(),p=room.players[0],e=room.world.enemies[0];room.world.grid=openGrid();position(p,{x:10.5,z:10.5});position(e,{x:10.7,z:10.5});
  step(room,now+10000);assert.equal(p.hp,3,'dormant entity never deals damage');assert.equal(p.scareId,0);
  room.director.stage='hunt';room.director.stageUntil=now+100000;e.active=true;e.mode='hunt';p.lastHitUntil=0;
  step(room,now+10001);assert.equal(p.hp,3);assert(e.attackAt>=now+11101,'close contact is telegraphed before damage');
  step(room,now+11000);assert.equal(p.hp,3);step(room,now+11102);assert.equal(p.hp,2);assert.equal(p.scareId,1);assert.equal(p.scareUntil,now+11852);
  step(room,now+12000);assert.equal(p.hp,2,'hit protection');step(room,now+13303);assert.equal(p.hp,1);step(room,now+15504);assert.equal(p.hp,0);assert(p.downed);assert.equal(room.phase,'lost');
}
{
  const {room}=setup(),p=room.players[0],e=room.world.enemies[0];room.world.grid=openGrid();position(p,{x:10.5,z:10.5});position(e,{x:3.5,z:10.5});
  e.active=true;room.director.stage='hunt';room.director.stageUntil=now+100000;step(room,now+1000);assert.equal(p.hp,3);assert.equal(p.scareId,0,'no distant jump damage');
  assert.equal(e.mode,'hunt');assert.equal(e.memoryUntil,now+7000);assert(e.x>5.5&&e.x<6.5,'entity moves faster than walking but slower than sprinting');
  const remembered={...e.target};
  room.world.grid=room.world.grid.map((row,z)=>z>0&&z<20?row.slice(0,8)+'#'+row.slice(9):row);p.noiseUntil=0;
  step(room,now+2000);assert.equal(e.mode,'hunt');assert.deepEqual(e.target,remembered,'entity pursues last known position behind walls');
  step(room,now+7100);assert.equal(e.mode,'patrol','memory expires after six seconds without sight/sound');
  p.noiseUntil=now+10000;step(room,now+7200);assert.equal(e.mode,'hunt','sprinting is audible through nearby walls');
}
{
  const {room}=setup(),p=room.players[0];room.world.grid=openGrid();position(p,{x:10.5,z:10.5});
  room.director.stage='warning';room.director.stageUntil=now+5000;step(room,now+5000);
  assert.equal(room.world.enemies[0].active,false,'no unseen spawn available means no unsafe materialization');
}
{
  const {room,tokens}=setup(['A','B']);room.players[0].lastSeen=now;touchPlayer(room,tokens[1],now+46000);assert.equal(room.hostId,room.players[1].id);
  advanceRoom(room,now+ROUND_MS+1);assert.equal(room.phase,'lost');applyAction(room,tokens[1],{action:'restart'},now+ROUND_MS+2);
  assert.equal(room.phase,'lobby');assert(room.players.every(p=>!p.downed&&!p.escaped&&!p.carrying&&p.scareId===0));assert.equal(room.director.stage,'quiet');assert.equal(room.world.enemies[0].active,false);assert.equal(room.world.keycard,null);
}
{
  const {room,token}=createRoom('ABCDEF','A',now),other=joinRoom(room,'B',now);touchPlayer(room,other,now+46000);
  assert.equal(room.players.length,1);assert.equal(room.hostId,room.players[0].id);assert.throws(()=>publicRoom(room,token,now+46000),/身份/);
}
console.log('PASS: 35 randomized reachable worlds; full solo fuse/circuit/keycard escape; co-op resource races, drop/revive; wrong circuits; director ranges and hidden wake; pursuit memory, telegraph/contact damage; 10-minute deadline/restart; movement speed, L-path, delayed input, collision budgets and token privacy.');
