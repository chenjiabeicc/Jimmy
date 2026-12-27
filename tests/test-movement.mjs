import assert from 'node:assert/strict';
import { MovementPrediction, canOccupy } from '../lib/movement.ts';
import { createRoom, applyAction } from '../lib/game.ts';

const open = Array.from({length:21}, (_,z) => Array.from({length:21}, (_,x) => x===0||z===0||x===20||z===20?'#':'.').join(''));
const close = (actual, expected, message) => assert.ok(Math.abs(actual-expected)<0.0001, `${message}: ${actual} != ${expected}`);

// Two acknowledgements must not apply the same historical correction twice.
{
  const prediction = new MovementPrediction(); prediction.reset({x:2.5,z:2.5});
  prediction.move(open,.2,0,false); prediction.packet(1,open);
  prediction.move(open,.2,0,false);
  prediction.acknowledge({x:2.65,z:2.5},1,open);
  close(prediction.position.x,2.85,'unacknowledged movement is replayed once');
  const packet = prediction.packet(2,open);
  close(packet.x,2.85,'next packet uses the reconciled path');
  prediction.move(open,.2,0,false);
  prediction.acknowledge({x:2.85,z:2.5},2,open);
  close(prediction.position.x,3.05,'second acknowledgement must not repeat correction');
  assert.equal(prediction.acknowledge({x:1,z:1},1,open),false);
  close(prediction.position.x,3.05,'stale response cannot rewind');
}

// A real L-shaped corridor needs waypoints; its endpoint diagonal crosses a wall.
{
  const grid = Array.from({length:21},(_,z)=>Array.from({length:21},(_,x)=>((x===2&&z>=2&&z<=6)||(z===6&&x>=2&&x<=7))?'.':'#').join(''));
  const {room,token}=createRoom('ABCDEF','test',1000);
  applyAction(room,token,{action:'start'},1000);
  room.world.grid=grid;
  const player=room.players[0];player.x=2.5;player.z=2.5;player.lastInput=1000;
  const prediction=new MovementPrediction();prediction.reset(player);
  for(let i=0;i<120;i++)prediction.move(grid,0,4/120,true);
  for(let i=0;i<75;i++)prediction.move(grid,2.5/75,0,true);
  const packet=prediction.packet(1,grid);
  assert.ok(packet.path.length>=2 && packet.path.length<=12);
  assert.ok(JSON.stringify({action:'input',input:packet}).length<4096);
  applyAction(room,token,{action:'input',input:{...packet,yaw:0}},3500);
  close(player.x,packet.x,'server follows the turn'); close(player.z,packet.z,'server follows the turn');
  prediction.acknowledge(player,player.seq,grid);
  close(prediction.position.x,packet.x,'corner confirmation does not pull the player back');
  assert.ok(canOccupy(grid,player.x,player.z));
}

// Simulate single-flight HTTP with variable round-trip delays and 60 Hz prediction.
// Input snapshots arrive after an outbound delay; movement continues while replies
// are in transit. The next packet includes only movement after its predecessor.
{
  const origin=10_000;
  const {room,token}=createRoom('ABCDEF','latency',origin);applyAction(room,token,{action:'start'},origin);
  room.world.grid=open;
  const player=room.players[0];player.x=3;player.z=3;player.lastInput=origin;
  const prediction=new MovementPrediction();prediction.reset(player);
  let time=origin,seq=0,frame=0,maxCorrection=0;
  const advance = milliseconds => {
    const frames=Math.round(milliseconds/(1000/60));
    for(let i=0;i<frames;i++) {
      const direction=Math.floor(frame/180)%4;
      const delta=2.1/60;
      prediction.move(open,[delta,0,-delta,0][direction],[0,delta,0,-delta][direction],false);
      time+=1000/60;frame++;
    }
  };
  advance(200);
  for(const rtt of [500,900,1500,600,1100,800,1400,500,900]) {
    const packet=prediction.packet(++seq,open);
    advance(rtt/2);
    applyAction(room,token,{action:'input',input:{...packet,yaw:0}},time);
    const reply={x:player.x,z:player.z,seq:player.seq};
    advance(rtt/2);
    const before={...prediction.position};
    prediction.acknowledge(reply,reply.seq,open);
    maxCorrection=Math.max(maxCorrection,Math.hypot(before.x-prediction.position.x,before.z-prediction.position.z));
  }
  assert.ok(maxCorrection<0.02, `normal latency must not cause visible rollback (${maxCorrection})`);
  const last=prediction.packet(++seq,open);
  applyAction(room,token,{action:'input',input:{...last,yaw:0}},time+100);
  close(player.x,last.x,'final server x converges');close(player.z,last.z,'final server z converges');
}

// A sprint release before transmission must still describe the already-run path.
{
  const prediction=new MovementPrediction();prediction.reset({x:3,z:3});
  prediction.move(open,.5,0,true);prediction.move(open,.2,0,false);
  const packet=prediction.packet(1,open);
  assert.equal(packet.sprint,true);
  assert.ok(prediction.pendingSprintCost()>0);
  prediction.acknowledge(packet,1,open);
  assert.equal(prediction.pendingSprintCost(),0);
}
console.log('PASS: delayed/out-of-order acknowledgements, L-corridor path preservation, variable 500–1500 ms HTTP latency without rollback, sprint release and authoritative convergence.');
