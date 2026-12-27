import assert from 'node:assert/strict';
import { createRoom, joinRoom, applyAction, advanceRoom, publicRoom, canStand, touchPlayer } from '../lib/game.ts';

const now=1_000_000;
function setup(names=['A']) {
  const {room,token}=createRoom('ABCDEF',names[0],now); const tokens=[token];
  for(const name of names.slice(1))tokens.push(joinRoom(room,name,now));
  for(const token of tokens.slice(1))applyAction(room,token,{action:'ready',ready:true},now);
  applyAction(room,token,{action:'start'},now);
  return {room,tokens};
}
function reachable(grid,start) {
  const key=(x,z)=>`${x},${z}`, queue=[[Math.floor(start.x),Math.floor(start.z)]], seen=new Set([key(...queue[0])]);
  for(let i=0;i<queue.length;i++)for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
    const [x,z]=queue[i],nx=x+dx,nz=z+dz,k=key(nx,nz);
    if(grid[nz]?.[nx]==='.'&&!seen.has(k)){seen.add(k);queue.push([nx,nz]);}
  }
  return seen;
}
for(let i=0;i<35;i++) {
  const {room}=createRoom('ABCDEF','A',now),w=room.world,seen=reachable(w.grid,w.spawn);
  assert.equal(w.generators.length,3);assert.equal(w.enemies.length,2);
  assert.equal(w.grid.length,21);assert(w.grid.every(row=>row.length===21));
  for(const p of [w.exit,...w.generators,...w.enemies]) {
    assert(seen.has(`${Math.floor(p.x)},${Math.floor(p.z)}`),'all objectives/entities reachable');
    assert(canStand(w.grid,p.x,p.z),'objectives in open floor');
  }
  assert(w.enemies.every(e=>Math.hypot(e.x-w.spawn.x,e.z-w.spawn.z)>10),'safe enemy spawn distance');
}

{
  const {room,tokens}=setup();const p=room.players[0],start={x:p.x,z:p.z};
  applyAction(room,tokens[0],{action:'input',input:{x:1000,z:1000,yaw:0,sprint:false,seq:1}},now+400);
  assert(Math.hypot(p.x-start.x,p.z-start.z)<=2.1*.4+1e-7,'speed cap rejects teleports');
  const before={x:p.x,z:p.z};
  applyAction(room,tokens[0],{action:'input',input:{x:0,z:0,yaw:0,sprint:false,seq:1}},now+800);
  assert.deepEqual({x:p.x,z:p.z},before,'stale packet cannot undo position');
  assert.throws(()=>applyAction(room,tokens[0],{action:'input',input:{x:NaN,z:0,yaw:0,sprint:false,seq:2}},now+900));
  const packetStart={x:p.x,z:p.z};
  for(let i=2;i<100;i++)applyAction(room,tokens[0],{action:'input',input:{x:100,z:100,yaw:0,sprint:false,seq:i}},now+900);
  assert(Math.hypot(p.x-packetStart.x,p.z-packetStart.z)<1.051,'same-time packet spam cannot bypass speed cap');
}

{
  const {room,tokens}=setup(),p=room.players[0];
  room.world.grid=Array.from({length:21},(_,z)=>Array.from({length:21},(_,x)=>(z===0||z===20||x===0||x===20||x===3)?'#':'.').join(''));
  p.x=2.5;p.z=2.5;
  applyAction(room,tokens[0],{action:'input',input:{x:7,z:2.5,yaw:0,sprint:true,seq:1}},now+1000);
  assert(p.x<=3-.18,'sampled collision cannot cross thin wall');assert(canStand(room.world.grid,p.x,p.z));
  room.world.generators[0]={id:'g',x:3.5,z:2.5,active:false};
  p.x=2.7;
  assert.throws(()=>applyAction(room,tokens[0],{action:'interact'},now+1100),/靠近/,'cannot interact through wall');
}

{
  const {room,tokens}=setup(['A','B']);const p=room.players[0],friend=room.players[1];
  friend.downed=true;friend.hp=0;p.x=2.2;p.z=2.5;friend.x=2.7;friend.z=2.5;
  applyAction(room,tokens[0],{action:'interact'},now+500);
  assert.equal(friend.hp,2);assert.equal(friend.downed,false);assert.equal(friend.lastHitUntil,now+6500);
  const generator=room.world.generators[0];p.x=generator.x;p.z=generator.z;
  applyAction(room,tokens[0],{action:'interact'},now+600);assert(generator.active);
  p.x=room.world.exit.x;p.z=room.world.exit.z;
  assert.throws(()=>applyAction(room,tokens[0],{action:'interact'},now+700),/没有电/);
  for(const g of room.world.generators)g.active=true;
  applyAction(room,tokens[0],{action:'interact'},now+800);
  assert(p.escaped);assert.equal(room.phase,'playing','teammates still need escape');
  friend.x=room.world.exit.x;friend.z=room.world.exit.z;
  applyAction(room,tokens[1],{action:'interact'},now+900);assert.equal(room.phase,'won');
  const projected=publicRoom(room,tokens[0],now+1000);
  assert(!JSON.stringify(projected).includes(tokens[1]));assert(!('token' in projected.players[0]));
}

{
  const {room}=setup();const p=room.players[0];
  // An open test floor isolates damage cadence from maze routing.
  room.world.grid=Array.from({length:21},(_,z)=>Array.from({length:21},(_,x)=>z===0||z===20||x===0||x===20?'#':'.').join(''));
  p.x=10.5;p.z=10.5;
  for(const enemy of room.world.enemies){enemy.x=10.6;enemy.z=10.5;}
  advanceRoom(room,now+5000);assert.equal(p.hp,3,'spawn grace');
  advanceRoom(room,now+8001);assert.equal(p.hp,2,'two overlapping enemies do not double-hit');
  advanceRoom(room,now+9000);assert.equal(p.hp,2,'invulnerability window');
  advanceRoom(room,now+9700);assert.equal(p.hp,1);
  advanceRoom(room,now+11400);assert.equal(p.hp,0);assert(p.downed);assert.equal(room.phase,'lost');
}

{
  const {room,tokens}=setup(['A','B']);room.players[0].lastSeen=now;
  touchPlayer(room,tokens[1],now+46000);assert.equal(room.hostId,room.players[1].id,'stale host transfers');
  advanceRoom(room,now+420001);assert.equal(room.phase,'lost','deadline ends game');
  applyAction(room,tokens[1],{action:'restart'},now+420002);
  assert.equal(room.phase,'lobby');assert(room.players.every(p=>!p.downed&&!p.escaped));
}

{
  const {room,token}=createRoom('ABCDEF','A',now),other=joinRoom(room,'B',now);
  touchPlayer(room,other,now+46000);
  assert.equal(room.players.length,1);assert.equal(room.hostId,room.players[0].id);
  assert.throws(()=>publicRoom(room,token,now+46000),/身份/);
}
console.log('PASS: 35 maze generations, movement/packet/collision limits, LOS interaction, revive, objective/escape, damage cooldown, timeouts, restart, stale-host recovery, public-token privacy.');
