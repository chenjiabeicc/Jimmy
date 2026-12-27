import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
/** Original Three.js scene with locally generated textures and a Canvas fallback. */
export type CameraPlayer = { x: number; z: number; yaw: number; pitch?:number; flashlight?:boolean; reduceScares?:boolean };
type Point = { x: number; z: number };
type SpritePlayer = Point & { id: string; name: string; color?: string | number; alive?: boolean; status?: string; downed?: boolean; escaped?: boolean; scareUntil?:number; scareId?:number };
type Machine = Point & { id?: string; active?: boolean; powered?: boolean; progress?: number; repaired?: boolean; fuseInserted?:boolean; sequence?:number[] };
type CreatureMotion = "stalk"|"windup"|"rush"|"chase"|"recover";
type RenderEnemy = Point & { id?:string; active?:boolean; mode?:"dormant"|"patrol"|"hunt"; yaw?:number; motion?:CreatureMotion;motionUntil?:number;cueId?:number;cueTargetId?:string|null };
type Fuse = Point & {id:string;takenBy:string|null;used:boolean};
type Keycard = Point & {collected:boolean;available:boolean};
type Director = {stage:"quiet"|"warning"|"blackout"|"hunt"|"recovery";eventId:number;eventKind:"power"|"whispers"|"stalker";stageUntil:number;intensity:number};
export type RenderRoom = {
  ownId?: string;
  grid?: string[];
  map?: string[] | { grid: string[]; exit?: Point; generators?: Machine[] };
  world?: { grid: string[]; exit?: Point; generators?: Machine[]; enemies?: RenderEnemy[]; requiredGenerators?: number; fuses?:Fuse[]; keycard?:Keycard|null };
  serverNow?:number;
  director?:Director;
  players: SpritePlayer[];
  enemy?: RenderEnemy;
  enemies?: RenderEnemy[];
  monster?: RenderEnemy;
  generators?: Machine[];
  exit?: Point & { open?: boolean; unlocked?: boolean };
  phase?: string;
  exitOpen?: boolean;
};

export function canMove(grid: string[], x: number, z: number, radius = .18): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  for (const dx of [-radius, 0, radius]) {
    for (const dz of [-radius, 0, radius]) {
      const cell = grid[Math.floor(z + dz)]?.[Math.floor(x + dx)];
      if (cell === undefined || cell === '#' || cell === '1') return false;
    }
  }
  return true;
}

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function seededNoise(x: number, y: number): number {
  const value = Math.imul(x + 173, 374761393) + Math.imul(y + 229, 668265263);
  return ((Math.imul(value ^ (value >>> 13), 1274126177) >>> 0) % 1000) / 1000;
}

function wallpaper(): HTMLCanvasElement {
  const canvas = makeCanvas(96, 128);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#9d8d4f';
  context.fillRect(0, 0, 96, 128);
  for (let y = 0; y < 128; y += 2) {
    for (let x = 0; x < 96; x += 2) {
      const n = seededNoise(x, y);
      context.fillStyle = `rgba(${n > .5 ? '214,192,116' : '36,32,16'},${.04 + n * .13})`;
      context.fillRect(x, y, 2, 2);
    }
  }
  for (let x = 0; x < 96; x += 16) {
    context.fillStyle = 'rgba(50,49,22,.14)';
    context.fillRect(x, 0, 1, 110);
    for (let y = 4; y < 110; y += 20) {
      context.beginPath();
      context.moveTo(x + 8, y);
      context.lineTo(x + 12, y + 6);
      context.lineTo(x + 8, y + 12);
      context.lineTo(x + 4, y + 6);
      context.closePath();
      context.strokeStyle = 'rgba(54,59,26,.25)';
      context.lineWidth = 1;
      context.stroke();
      context.fillStyle = 'rgba(68,68,32,.13)';
      context.fill();
    }
  }
  for (let i = 0; i < 7; i++) {
    const x = seededNoise(i, 97) * 96;
    const y = seededNoise(i, 62) * 100;
    const gradient = context.createRadialGradient(x, y, 0, x, y, 12 + i * 2);
    gradient.addColorStop(0, 'rgba(32,31,15,.19)');
    gradient.addColorStop(1, 'rgba(32,31,15,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 96, 112);
  }
  context.fillStyle = '#514b2b'; context.fillRect(0, 115, 96, 13);
  context.fillStyle = '#b3a46a'; context.fillRect(0, 113, 96, 2);
  context.fillStyle = '#302e1c'; context.fillRect(0, 126, 96, 2);
  context.fillStyle = 'rgba(39,36,19,.24)'; context.fillRect(0, 0, 2, 128);
  return canvas;
}

const suitColors = ['#e6c44c', '#72b3b0', '#bc91b5', '#df8d59'];

function teammate(color: string): HTMLCanvasElement {
  const canvas = makeCanvas(96, 150);
  const context = canvas.getContext('2d')!;
  const gradient = context.createLinearGradient(26, 0, 70, 0);
  gradient.addColorStop(0, '#343526'); gradient.addColorStop(.4, color); gradient.addColorStop(.7, color); gradient.addColorStop(1, '#41412c');
  context.fillStyle = 'rgba(0,0,0,.3)';
  context.beginPath(); context.ellipse(48, 143, 30, 6, 0, 0, Math.PI * 2); context.fill();
  context.strokeStyle = '#242b27'; context.lineWidth = 14;
  context.beginPath(); context.moveTo(37, 102); context.lineTo(32, 140); context.moveTo(59, 102); context.lineTo(65, 140); context.stroke();
  context.strokeStyle = gradient; context.lineWidth = 17; context.lineCap = 'round';
  context.beginPath(); context.moveTo(31, 64); context.lineTo(18, 105); context.moveTo(65, 64); context.lineTo(79, 105); context.stroke();
  context.fillStyle = gradient;
  context.beginPath(); context.roundRect(27, 50, 42, 66, 14); context.fill();
  context.beginPath(); context.ellipse(48, 34, 24, 28, 0, 0, Math.PI * 2); context.fill();
  context.fillStyle = '#0c1719'; context.beginPath(); context.roundRect(30, 23, 36, 25, 9); context.fill();
  const glass = context.createLinearGradient(30, 20, 63, 45);
  glass.addColorStop(0, '#506665'); glass.addColorStop(.4, '#152a2b'); glass.addColorStop(1, '#071014');
  context.fillStyle = glass; context.beginPath(); context.roundRect(33, 26, 30, 19, 6); context.fill();
  context.fillStyle = '#b6cfbb'; context.fillRect(36, 27, 12, 2);
  context.fillStyle = '#dde6b6'; context.fillRect(30, 70, 36, 4); context.fillRect(30, 91, 36, 3);
  context.fillStyle = '#273430'; context.fillRect(42, 75, 13, 12);
  context.fillStyle = '#a7e4b7'; context.fillRect(46, 78, 5, 3);
  context.strokeStyle = '#4f5038'; context.lineWidth = 1.5;
  context.beginPath(); context.moveTo(48, 52); context.lineTo(48, 111); context.stroke();
  return canvas;
}

/** Slow, irregular lamp failures: never rapid full-screen flashes. */
function directorLight(room:RenderRoom,time:number,reduced:boolean):number{
  const d=room.director;if(!d)return 1;
  if(d.stage==='quiet')return 1;
  if(d.stage==='blackout')return d.eventKind==='power'?.015:.065;
  if(d.stage==='hunt')return .10+(1-d.intensity)*.13;
  if(d.stage==='recovery')return .62;
  const base=.62-d.intensity*.28;
  if(reduced)return base;
  const clock=room.serverNow??time,interval=1250,bucket=Math.floor(clock/interval),phase=(clock%interval)/interval;
  const failure=seededNoise(bucket,d.eventId??0);
  return failure>.38&&phase<.13+failure*.075 ? .06 : base;
}
function exitIsOpen(room:RenderRoom,generators:Machine[],exit?:Point&{open?:boolean;unlocked?:boolean}):boolean{
  const power=generators.length>0&&generators.every(g=>g.active||g.powered||g.repaired);
  const keyRequired=room.world?.fuses!==undefined||room.world?.keycard!==undefined;
  return Boolean(room.exitOpen||exit?.open||exit?.unlocked||(power&&(!keyRequired||room.world?.keycard?.collected)));
}
function creatureFace():HTMLCanvasElement{
  const c=makeCanvas(256,384),x=c.getContext('2d')!;
  // Original, asymmetrical parchment face: no photographic assets.
  x.beginPath();x.moveTo(78,18);x.bezierCurveTo(122,-3,201,28,204,99);x.bezierCurveTo(206,144,188,178,183,226);x.bezierCurveTo(179,297,150,363,122,378);x.bezierCurveTo(79,366,55,299,48,223);x.bezierCurveTo(41,166,32,103,48,60);x.bezierCurveTo(56,39,63,25,78,18);x.closePath();
  const skin=x.createLinearGradient(35,80,208,208);skin.addColorStop(0,'#3b4840');skin.addColorStop(.25,'#8f9d84');skin.addColorStop(.47,'#a5b198');skin.addColorStop(.70,'#74816c');skin.addColorStop(1,'#303e36');x.fillStyle=skin;x.fill();x.save();x.clip();
  for(let i=0;i<55;i++){const px=seededNoise(i,72)*256,py=seededNoise(i,81)*384,r=8+seededNoise(i,3)*24;const patch=x.createRadialGradient(px,py,0,px,py,r);patch.addColorStop(0,i%3?'rgba(29,48,36,.27)':'rgba(91,63,47,.22)');patch.addColorStop(1,'rgba(30,42,32,0)');x.fillStyle=patch;x.fillRect(px-r,py-r,r*2,r*2);}
  for(let i=0;i<5500;i++){const px=seededNoise(i,32)*256,py=seededNoise(i,63)*384;x.fillStyle=i%3?'rgba(20,38,28,.055)':'rgba(234,236,201,.065)';x.fillRect(px,py,1,1+seededNoise(i,91)*2);}
  // Sunken temples and uneven cheek bones create depth before the geometry does.
  for(const[px,py,rx,ry]of [[77,121,47,42],[174,105,39,48],[62,212,29,68],[177,224,28,78]]){x.save();x.translate(px,py);x.scale(rx,ry);const shadow=x.createRadialGradient(0,0,.12,0,0,1);shadow.addColorStop(0,'rgba(8,18,14,.81)');shadow.addColorStop(.47,'rgba(20,32,24,.57)');shadow.addColorStop(1,'rgba(31,44,33,0)');x.fillStyle=shadow;x.fillRect(-1,-1,2,2);x.restore();}
  x.strokeStyle='rgba(218,225,190,.38)';x.lineWidth=3;x.beginPath();x.moveTo(47,104);x.quadraticCurveTo(74,76,110,95);x.moveTo(148,84);x.quadraticCurveTo(179,67,196,92);x.moveTo(48,184);x.quadraticCurveTo(70,190,87,210);x.moveTo(178,172);x.lineTo(154,205);x.stroke();
  x.fillStyle='#040a08';x.beginPath();x.moveTo(52,123);x.lineTo(71,112);x.lineTo(102,118);x.lineTo(96,130);x.lineTo(73,136);x.closePath();x.moveTo(153,103);x.lineTo(175,89);x.lineTo(189,99);x.lineTo(182,119);x.lineTo(163,121);x.closePath();x.fill();
  x.fillStyle='#a5b5a0';x.globalAlpha=.72;x.beginPath();x.ellipse(84,125,2.0,2.7,0,0,Math.PI*2);x.ellipse(172,111,1.5,2.0,0,0,Math.PI*2);x.fill();x.globalAlpha=1;
  x.fillStyle='#394639';x.beginPath();x.moveTo(130,119);x.lineTo(107,191);x.lineTo(137,179);x.lineTo(145,162);x.closePath();x.fill();x.strokeStyle='#b8c1a6';x.lineWidth=2;x.beginPath();x.moveTo(127,128);x.lineTo(116,172);x.stroke();
  // A crooked vertical tear: its edges and cavity are intentionally not an oval.
  x.fillStyle='#34382c';x.beginPath();x.moveTo(110,188);x.lineTo(135,193);x.lineTo(156,218);x.lineTo(145,251);x.lineTo(159,286);x.lineTo(139,324);x.lineTo(123,349);x.lineTo(114,322);x.lineTo(102,308);x.lineTo(103,272);x.lineTo(89,246);x.lineTo(101,215);x.closePath();x.fill();
  x.fillStyle='#030907';x.beginPath();x.moveTo(113,201);x.lineTo(129,202);x.lineTo(143,221);x.lineTo(133,252);x.lineTo(146,285);x.lineTo(132,318);x.lineTo(124,334);x.lineTo(123,312);x.lineTo(114,301);x.lineTo(115,268);x.lineTo(100,246);x.lineTo(110,220);x.closePath();x.fill();
  x.strokeStyle='#68755e';x.lineWidth=2;x.beginPath();x.moveTo(106,193);x.lineTo(95,216);x.lineTo(85,245);x.lineTo(99,277);x.lineTo(98,309);x.moveTo(158,216);x.lineTo(148,252);x.lineTo(163,285);x.lineTo(145,321);x.stroke();
  x.fillStyle='#8b977c';for(const[px,py,w,h]of [[109,203,6,12],[120,202,5,15],[132,216,5,10],[124,314,4,8]]){x.beginPath();x.moveTo(px,py);x.lineTo(px+w,py+2);x.lineTo(px+w-2,py+h);x.lineTo(px+2,py+h-3);x.closePath();x.fill();}
  x.strokeStyle='#273529';x.lineWidth=1.8;for(const points of [[[75,26],[87,57],[75,80],[92,93]],[[162,29],[157,55],[174,70]],[[38,134],[58,152],[51,171],[70,190]],[[190,145],[176,163],[181,188],[161,198]],[[74,236],[61,264],[77,290]],[[158,302],[169,327],[150,346]],[[118,357],[126,371]]]){x.beginPath();points.forEach(([px,py],i)=>i?x.lineTo(px,py):x.moveTo(px,py));x.stroke();}
  x.strokeStyle='rgba(84,45,34,.68)';x.lineWidth=2;x.beginPath();x.moveTo(62,142);x.lineTo(65,165);x.lineTo(72,184);x.moveTo(166,265);x.lineTo(171,282);x.lineTo(159,306);x.stroke();x.restore();return c;
}
function creatureCloth():THREE.CanvasTexture{
  const c=makeCanvas(256,256),x=c.getContext('2d')!;x.fillStyle='#596255';x.fillRect(0,0,256,256);
  for(let y=0;y<256;y+=2)for(let xx=0;xx<256;xx+=2){const n=seededNoise(xx,y);x.fillStyle=`rgba(${n>.5?'120,135,112':'7,18,14'},${.08+n*.19})`;x.fillRect(xx,y,2,2);}
  for(let i=0;i<35;i++){const xx=seededNoise(i,32)*256,yy=seededNoise(i,62)*256;x.strokeStyle=i%4?'rgba(13,27,21,.6)':'rgba(141,152,124,.18)';x.lineWidth=1+i%3;x.beginPath();x.moveTo(xx,yy);x.bezierCurveTo(xx-8,yy+13,xx+5,yy+27,xx-4,yy+39);x.stroke();}
  const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.colorSpace=THREE.SRGBColorSpace;return t;
}
function clearSight(grid:string[],from:Point,to:Point):boolean{
  const steps=Math.max(1,Math.ceil(Math.hypot(to.x-from.x,to.z-from.z)*10));
  for(let i=1;i<steps;i++){const cell=grid[Math.floor(from.z+(to.z-from.z)*i/steps)]?.[Math.floor(from.x+(to.x-from.x)*i/steps)];if(cell===undefined||cell==='#'||cell==='1')return false;}return true;
}
function taskSprite(kind:'fuse'|'keycard'):HTMLCanvasElement{
  const c=makeCanvas(80,100),x=c.getContext('2d')!;x.fillStyle='rgba(0,0,0,.35)';x.beginPath();x.ellipse(40,91,25,6,0,0,Math.PI*2);x.fill();
  if(kind==='fuse'){x.save();x.translate(40,58);x.rotate(.32);x.fillStyle='#8eaba1';x.fillRect(-9,-28,18,58);x.fillStyle='#cbd6c4';x.fillRect(-11,-31,22,10);x.fillRect(-11,23,22,10);x.fillStyle='#65c8cb';x.fillRect(-4,-18,8,37);x.strokeStyle='#d5eee0';x.lineWidth=2;x.beginPath();x.moveTo(0,-20);x.lineTo(-3,-5);x.lineTo(3,5);x.lineTo(0,20);x.stroke();x.restore();}
  else{x.save();x.translate(40,60);x.rotate(-.15);x.fillStyle='#cad4c2';x.fillRect(-27,-19,54,38);x.fillStyle='#2e5550';x.fillRect(-27,-12,54,9);x.fillStyle='#ddbe65';x.fillRect(-18,3,12,9);x.fillStyle='#607768';x.fillRect(0,3,17,3);x.fillRect(0,9,10,2);x.restore();}
  x.strokeStyle=kind==='fuse'?'#76d5d5':'#e2ca74';x.lineWidth=2;x.beginPath();x.moveTo(30,8);x.lineTo(40,18);x.lineTo(50,8);x.stroke();return c;
}

function shadowEntity(pose:'stalk'|'windup'|'rush'='stalk'):HTMLCanvasElement{
  const canvas=makeCanvas(180,320),x=canvas.getContext('2d')!,crouch=pose==='windup'?38:pose==='rush'?20:0;
  const wet=x.createLinearGradient(40,110,139,225);wet.addColorStop(0,'#26352b');wet.addColorStop(.45,'#52604e');wet.addColorStop(.6,'#3c4c3b');wet.addColorStop(1,'#1c2c22');
  x.lineCap='round';x.strokeStyle='#344833';x.lineWidth=17;
  x.beginPath();x.moveTo(80,202);x.lineTo(pose==='rush'?55:69,254);x.lineTo(pose==='rush'?33:61,306);x.moveTo(104,200);x.lineTo(pose==='rush'?125:113,249);x.lineTo(pose==='rush'?146:119,307);x.stroke();
  x.fillStyle=wet;x.beginPath();x.moveTo(62,102+crouch);x.bezierCurveTo(70,91+crouch,113,106+crouch,124,119+crouch);x.lineTo(107,209);x.lineTo(89,222);x.lineTo(82,210);x.lineTo(74,229);x.lineTo(64,197);x.closePath();x.fill();
  x.strokeStyle='#52604b';x.lineWidth=1.5;for(let i=0;i<4;i++){x.beginPath();x.moveTo(83,127+crouch+i*10);x.quadraticCurveTo(67,126+crouch+i*10,66,134+crouch+i*10);x.moveTo(86,127+crouch+i*10);x.quadraticCurveTo(110,130+crouch+i*10,115,140+crouch+i*10);x.stroke();}
  const handL=pose==='rush'?[17,173]:pose==='windup'?[25,267]:[20,285],handR=pose==='rush'?[163,153]:[150,235];
  x.strokeStyle=wet;x.lineWidth=14;x.beginPath();x.moveTo(63,112+crouch);x.lineTo(34,182+crouch*.4);x.lineTo(handL[0],handL[1]);x.moveTo(120,122+crouch);x.lineTo(142,173+crouch*.3);x.lineTo(handR[0],handR[1]);x.stroke();
  x.strokeStyle='#617258';x.lineWidth=4;for(let i=0;i<4;i++){x.beginPath();x.moveTo(handL[0]+i*4,handL[1]);x.lineTo(handL[0]-8+i*6,Math.min(312,handL[1]+22+i*3));x.lineTo(handL[0]-5+i*6,Math.min(316,handL[1]+31+i*3));x.moveTo(handR[0]+i*3,handR[1]);x.lineTo(handR[0]+6+i*4,handR[1]+23-i*3);x.stroke();}
  x.strokeStyle='#707c67';x.lineWidth=9;x.beginPath();x.moveTo(87,112+crouch);x.lineTo(103,90+crouch);x.lineTo(96,73+crouch);x.stroke();
  x.save();x.translate(97,64+crouch);x.rotate(pose==='windup'?-.46:pose==='rush'?-.16:-.31);x.drawImage(creatureFace(),-29,-50,58,99);x.restore();
  return canvas;
}

function generator(active: boolean, fused=false): HTMLCanvasElement {
  const canvas = makeCanvas(108, 136);
  const context = canvas.getContext('2d')!;
  const accent = active ? '#a6ebc4' : fused ? '#7ad4d5' : '#e8ba54';
  context.fillStyle = 'rgba(0,0,0,.4)'; context.beginPath(); context.ellipse(54, 127, 42, 7, 0, 0, Math.PI * 2); context.fill();
  context.strokeStyle = '#171b17'; context.lineWidth = 6;
  context.beginPath(); context.moveTo(26, 126); context.lineTo(26, 45); context.moveTo(80, 126); context.lineTo(80, 45); context.stroke();
  const body = context.createLinearGradient(18, 0, 88, 0);
  body.addColorStop(0, '#5c6456'); body.addColorStop(.6, '#3c4943'); body.addColorStop(1, '#232d28');
  context.fillStyle = body; context.beginPath(); context.roundRect(15, 27, 78, 89, 3); context.fill();
  context.fillStyle = '#889276'; context.fillRect(14, 24, 80, 5);
  context.fillStyle = '#131f1c'; context.fillRect(25, 38, 58, 32);
  context.fillStyle = accent; context.shadowBlur = active ? 16 : 7; context.shadowColor = accent;
  context.fillRect(31, 45, active ? 45 : 12, 4); context.fillRect(31, 55, active ? 32 : 7, 3); context.shadowBlur = 0;
  context.fillStyle = '#e7d892'; context.fillRect(25, 82, 25, 17);
  context.fillStyle = '#31382b'; context.font = 'bold 12px monospace'; context.fillText('⚡', 31, 95);
  context.fillStyle = active ? '#76d8a3' : '#a84d35'; context.beginPath(); context.arc(70, 88, 8, 0, Math.PI * 2); context.fill();
  context.fillStyle = '#18211b'; context.fillRect(22, 106, 63, 4);
  context.strokeStyle = '#202820'; context.lineWidth = 4;
  context.beginPath(); context.moveTo(38, 25); context.lineTo(38, 15); context.lineTo(68, 15); context.lineTo(68, 25); context.stroke();
  return canvas;
}

function exitDoor(open: boolean): HTMLCanvasElement {
  const canvas = makeCanvas(128, 200);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#333b30'; context.fillRect(7, 11, 114, 189);
  context.fillStyle = '#151c17'; context.fillRect(14, 19, 100, 181);
  const glow = context.createLinearGradient(20, 0, 110, 0);
  glow.addColorStop(0, open ? '#114b39' : '#252f28'); glow.addColorStop(.7, open ? '#36866a' : '#455042'); glow.addColorStop(1, '#0e1914');
  context.fillStyle = glow; context.fillRect(20, 24, 88, 176);
  context.fillStyle = open ? '#a4f0bb' : '#d5c889'; context.shadowBlur = 16; context.shadowColor = context.fillStyle;
  context.fillRect(26, 30, 76, 24); context.shadowBlur = 0;
  context.fillStyle = '#153c2b'; context.font = 'bold 17px monospace'; context.textAlign = 'center'; context.fillText('EXIT', 64, 48);
  context.fillStyle = '#91a88e'; context.fillRect(29, 119, 69, 5);
  context.fillStyle = '#17271d'; context.fillRect(58, 68, 2, 128);
  if (open) { context.fillStyle = 'rgba(191,255,209,.35)'; context.fillRect(61, 58, 4, 142); }
  return canvas;
}

function worldData(room: RenderRoom): {grid: string[]; generators: Machine[]; exit?: Point & {open?: boolean; unlocked?: boolean}} {
  const objectMap = room.map && !Array.isArray(room.map) ? room.map : room.world;
  return {
    grid: room.grid ?? (Array.isArray(room.map) ? room.map : objectMap?.grid) ?? [],
    generators: room.generators ?? objectMap?.generators ?? [],
    exit: room.exit ?? objectMap?.exit,
  };
}

function createRaycasterFallback(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d', { alpha: false })!;
  const wall = wallpaper();
  const entity = shadowEntity(),windupEntity=shadowEntity("windup"),rushEntity=shadowEntity("rush");
  const machines = [generator(false), generator(false,true), generator(true)];
  const fuseImage=taskSprite("fuse"),keyImage=taskSprite("keycard"),scareImage=creatureFace();
  let lightLevel=1,calmLight=1,lastScare=-1,scareAt=-10000;
  const doors = [exitDoor(false), exitDoor(true)];
  const suits = new Map<string, HTMLCanvasElement>();
  const positions = new Map<string, Point>();
  let previousTime = 0;
  const floorCanvas = makeCanvas(320, 180);
  const floorContext = floorCanvas.getContext('2d', {alpha: false})!;
  let floorPixels = floorContext.createImageData(320, 180);
  let zbuffer = new Float32Array(800);
  let disposed = false;
  let width = 640;
  let height = 360;
  let vignette: CanvasGradient;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function resize() {
    if (disposed) return;
    const bounds = canvas.getBoundingClientRect();
    width = Math.max(320, Math.min(800, Math.round(bounds.width || 640)));
    height = Math.max(220, Math.min(600, Math.round(width * ((bounds.height || 360) / (bounds.width || 640)))));
    canvas.width = width;
    canvas.height = height;
    context.imageSmoothingEnabled = false;
    floorCanvas.width = Math.ceil(width / 3);
    floorCanvas.height = Math.ceil(height / 3);
    floorPixels = floorContext.createImageData(floorCanvas.width, floorCanvas.height);
    zbuffer = new Float32Array(width);
    vignette = context.createRadialGradient(width / 2, height * .51, width * .08, width / 2, height * .51, Math.max(width, height) * .64);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(.55, 'rgba(0,0,0,.12)');
    vignette.addColorStop(1, 'rgba(0,0,0,.92)');
  }
  resize();

  function render({room, player, time, moving = false}: {room: RenderRoom; player: CameraPlayer; time: number; moving?: boolean}) {
    if (disposed || !context) return;
    const {grid, generators, exit} = worldData(room);
    const frameDelta = Math.min(100, Math.max(1, time - previousTime));
    previousTime = time;
    const smoothPosition = (key: string, point: Point): Point => {
      const old = positions.get(key);
      if (!old || Math.hypot(old.x-point.x,old.z-point.z) > 3) {
        const fresh = {x: point.x,z: point.z}; positions.set(key,fresh); return fresh;
      }
      const amount = 1-Math.exp(-frameDelta/90);
      old.x += (point.x-old.x)*amount; old.z += (point.z-old.z)*amount;
      return old;
    };
    if (!grid.length) {
      context.fillStyle = '#111611'; context.fillRect(0, 0, width, height);
      return;
    }
    const directionX = Math.cos(player.yaw);
    const directionZ = Math.sin(player.yaw);
    const planeSize = .72;
    const planeX = -directionZ * planeSize;
    const planeZ = directionX * planeSize;
    const projection = width / (2 * planeSize);
    const bob = reducedMotion.matches ? 0 : moving ? Math.sin(time * .011) * 2.1 : Math.sin(time * .0011) * .35;
    const horizon = height * .49 + bob + Math.max(-.6,Math.min(.6,player.pitch??0))*height*.58;
    const eyeHeight = .62;
    lightLevel+=(directorLight(room,time,reducedMotion.matches||!!player.reduceScares)-lightLevel)*(1-Math.exp(-frameDelta/150));
    const calmTarget=!room.director||room.director.stage==='quiet'?1:room.director.stage==='recovery'?.65:0;
    calmLight+=(calmTarget-calmLight)*(1-Math.exp(-frameDelta/400));
    const torch=player.flashlight!==false;
    const flicker=.08+lightLevel*.92;
    const floorWidth = floorCanvas.width;
    const floorHeight = floorCanvas.height;
    const pixels = floorPixels.data;
    for (let fy = 0; fy < floorHeight; fy++) {
      const screenY = (fy + .5) / floorHeight * height;
      const isFloor = screenY > horizon;
      const rowDistance = Math.min(40, (isFloor ? eyeHeight : .88) * projection / Math.max(.3, Math.abs(screenY - horizon)));
      const stepX = 2 * planeX * rowDistance / floorWidth;
      const stepZ = 2 * planeZ * rowDistance / floorWidth;
      let worldX = player.x + (directionX - planeX) * rowDistance;
      let worldZ = player.z + (directionZ - planeZ) * rowDistance;
      for (let fx = 0; fx < floorWidth; fx++) {
        const tx = Math.floor(worldX * 14);
        const tz = Math.floor(worldZ * 14);
        const noise = seededNoise(tx, tz);
        const normX = (fx / floorWidth - .5) * 2;
        const spotlight = Math.max(0, 1 - Math.abs(normX) * 1.1);
        const light = Math.max(.035,((isFloor?.12:.10)*flicker + (isFloor?.11:.08)*calmLight + (torch?.64*Math.pow(spotlight,3):0))*Math.exp(-rowDistance*.15));
        const seam = Math.abs(worldX % 1) < .025 || Math.abs(worldZ % 1) < .025;
        const lamp = !isFloor && (Math.floor(worldX) + Math.floor(worldZ)) % 4 === 0 && Math.abs(worldX % 1 - .5) < .30 && Math.abs(worldZ % 1 - .5) < .06 && rowDistance < 13;
        const base = isFloor ? (noise * 27 + 76) : (noise * 15 + (seam ? 95 : 146));
        const index = (fy * floorWidth + fx) * 4;
        pixels[index] = lamp ? 152 * flicker : base * light;
        pixels[index + 1] = lamp ? 157 * flicker : base * .96 * light;
        pixels[index + 2] = lamp ? 109 * flicker : base * (isFloor ? .57 : .72) * light;
        pixels[index + 3] = 255;
        worldX += stepX; worldZ += stepZ;
      }
    }
    floorContext.putImageData(floorPixels, 0, 0);
    context.drawImage(floorCanvas, 0, 0, width, height);

    for (let screenX = 0; screenX < width; screenX += 2) {
      const cameraX = 2 * screenX / width - 1;
      const rayX = directionX + planeX * cameraX;
      const rayZ = directionZ + planeZ * cameraX;
      let mapX = Math.floor(player.x);
      let mapZ = Math.floor(player.z);
      const deltaX = Math.abs(1 / (rayX || 1e-10));
      const deltaZ = Math.abs(1 / (rayZ || 1e-10));
      const stepX = rayX < 0 ? -1 : 1;
      const stepZ = rayZ < 0 ? -1 : 1;
      let sideX = (rayX < 0 ? player.x - mapX : mapX + 1 - player.x) * deltaX;
      let sideZ = (rayZ < 0 ? player.z - mapZ : mapZ + 1 - player.z) * deltaZ;
      let side = 0;
      for (let step = 0; step < 80; step++) {
        if (sideX < sideZ) {sideX += deltaX; mapX += stepX; side = 0;}
        else {sideZ += deltaZ; mapZ += stepZ; side = 1;}
        const cell = grid[mapZ]?.[mapX];
        if (cell === undefined || cell === '#' || cell === '1') break;
      }
      const distance = Math.max(.04, side === 0 ? sideX - deltaX : sideZ - deltaZ);
      zbuffer[screenX] = distance;
      if (screenX + 1 < width) zbuffer[screenX + 1] = distance;
      const wallHeight = 1.5 * projection / distance;
      const bottom = horizon + eyeHeight * projection / distance;
      const top = bottom - wallHeight;
      let wallX = side === 0 ? player.z + distance * rayZ : player.x + distance * rayX;
      wallX -= Math.floor(wallX);
      let textureX = Math.floor(wallX * wall.width);
      if ((side === 0 && rayX > 0) || (side === 1 && rayZ < 0)) textureX = wall.width - textureX - 1;
      context.drawImage(wall, textureX, 0, 1, wall.height, screenX, top, 2, wallHeight);
      const beam = .075+.27*lightLevel+.16*calmLight+(torch?.78*Math.pow(Math.max(0, 1-Math.abs(cameraX)*1.45),2.1):0);
      const shade = 1 - Math.min(.92, Math.max(.055, Math.exp(-distance * .15) * beam * (side ? .84 : 1)));
      context.fillStyle = `rgba(2,7,5,${shade})`;
      context.fillRect(screenX, Math.max(0, top), 2, Math.min(height, bottom) - Math.max(0, top));
    }

    const sprites: {x:number;z:number; image:HTMLCanvasElement;height:number; width:number; name?:string; glow?:string; enemy?:boolean}[] = [];
    for (const teammatePlayer of room.players) {
      if (teammatePlayer.id === room.ownId || (Math.hypot(teammatePlayer.x - player.x, teammatePlayer.z - player.z) < .08)) continue;
      if (teammatePlayer.status === 'escaped' || teammatePlayer.escaped) continue;
      const color = typeof teammatePlayer.color === 'string' ? teammatePlayer.color : suitColors[(teammatePlayer.color ?? room.players.indexOf(teammatePlayer)) % 4];
      if (!suits.has(color)) suits.set(color, teammate(color));
      sprites.push({...smoothPosition(`player-${teammatePlayer.id}`,teammatePlayer),image:suits.get(color)!,height:teammatePlayer.alive === false || teammatePlayer.downed ? .45 : 1.12,width:.66,name:teammatePlayer.name,glow:color});
    }
    for (const machine of generators) {
      const active = Boolean(machine.active || machine.powered || machine.repaired);
      sprites.push({...machine,image:machines[active ? 2 : machine.fuseInserted ? 1 : 0],height:.75,width:.6,glow:active?'#91d6ae':machine.fuseInserted?'#7bd5db':'#dac163'});
    }
    if (exit) {
      const active = exitIsOpen(room,generators,exit);
      sprites.push({...exit,image:doors[active?1:0],height:1.45,width:.9,glow:active?'#91d6ae':undefined});
    }
    for(const item of room.world?.fuses??[])if(!item.used&&item.takenBy===null)sprites.push({...item,image:fuseImage,height:.36,width:.29,name:'保险丝',glow:'#7fd6d0'});
    const card=room.world?.keycard;if(card?.available&&!card.collected)sprites.push({...card,image:keyImage,height:.36,width:.34,name:'门禁卡',glow:'#e2cc78'});
    const enemies = room.enemies ?? room.world?.enemies ?? (room.enemy ? [room.enemy] : room.monster ? [room.monster] : []);
    let nearestEnemy = 99;
    for (let enemyIndex=0;enemyIndex<enemies.length;enemyIndex++) {
      const enemy = enemies[enemyIndex];
      if (enemy.active === false || enemy.mode === "dormant") continue;
      const ex=enemy.x-player.x,ez=enemy.z-player.z,front=ex*directionX+ez*directionZ;
      if(front>.1&&Math.abs(-ex*directionZ+ez*directionX)<front*.8&&clearSight(grid,player,enemy))nearestEnemy = Math.min(nearestEnemy, Math.hypot(ex,ez));
      const motion=enemy.motion??(enemy.mode==='hunt'?'chase':'stalk');
      sprites.push({...smoothPosition(`enemy-${enemyIndex}`,enemy),image:motion==='windup'?windupEntity:motion==='rush'?rushEntity:entity,height:motion==='windup'?1.40:motion==='rush'?1.57:1.78,width:motion==='rush'?.99:.92,enemy:true});
    }
    sprites.sort((a,b) => Math.hypot(b.x-player.x,b.z-player.z) - Math.hypot(a.x-player.x,a.z-player.z));
    for (const sprite of sprites) {
      const dx = sprite.x - player.x;
      const dz = sprite.z - player.z;
      const depth = dx * directionX + dz * directionZ;
      const sideDistance = -dx * directionZ + dz * directionX;
      if (depth < .12 || depth > 20) continue;
      const spriteWidth = sprite.width * projection / depth;
      const spriteHeight = sprite.height * projection / depth;
      const center = width / 2 + sideDistance * projection / depth;
      const left = center - spriteWidth / 2;
      const floor = horizon + eyeHeight * projection / depth;
      const top = floor - spriteHeight + (sprite.enemy && !reducedMotion.matches ? Math.sin(time * .004) * 2 : 0);
      if (left > width || left + spriteWidth < 0) continue;
      const opacity = sprite.enemy ? Math.max(.55, 1-depth*.018) : Math.max(.23,1-depth*.055);
      context.globalAlpha = opacity;
      for (let sx = Math.max(0,Math.floor(left)); sx < Math.min(width,left+spriteWidth); sx+=2) {
        if (depth > zbuffer[sx] + .025) continue;
        const sampleX = Math.min(sprite.image.width-1, Math.max(0,(sx-left)/spriteWidth*sprite.image.width));
        context.drawImage(sprite.image,sampleX,0,Math.max(1,sprite.image.width/spriteWidth*2),sprite.image.height,sx,top,2,spriteHeight);
      }
      context.globalAlpha = 1;
      const centerColumn = Math.floor(Math.max(0,Math.min(width-1,center)));
      if (sprite.name && depth < 7 && center > 0 && center < width && depth < zbuffer[centerColumn]) {
        context.font = `${Math.max(11,Math.min(14,width/40))}px system-ui,sans-serif`;
        context.textAlign = 'center'; context.textBaseline = 'bottom';
        context.fillStyle = '#e0e8c8'; context.shadowColor = '#000'; context.shadowBlur = 5;
        context.fillText(sprite.name, center, Math.max(20, top - 6)); context.shadowBlur = 0;
      }
    }
    // The handheld torch stays in camera space without changing player motion.
    context.save();context.translate(width*.76,height*.98+(moving&&!reducedMotion.matches?Math.sin(time*.01)*2:0));context.rotate(-.27);context.fillStyle='#161e1a';context.beginPath();context.roundRect(-12,-64,25,94,8);context.fill();context.fillStyle='#3a443b';context.beginPath();context.ellipse(0,-65,22,12,0,0,Math.PI*2);context.fill();context.fillStyle=torch?'#b4b59a':'#272f29';context.beginPath();context.ellipse(0,-68,16,7,0,0,Math.PI*2);context.fill();context.strokeStyle='#73755e';context.lineWidth=2;context.beginPath();context.moveTo(-10,-23);context.lineTo(10,-23);context.stroke();context.restore();
    context.fillStyle = vignette; context.fillRect(0,0,width,height);
    if (nearestEnemy < 3.7 && !player.reduceScares) {
      const danger = (1-nearestEnemy/3.7)*(reducedMotion.matches ? .08 : .08+.02*Math.sin(time*.004));
      context.fillStyle = `rgba(105,20,8,${Math.max(0,danger)})`; context.fillRect(0,0,width,height);
    }
    context.fillStyle = 'rgba(0,0,0,.075)';
    for(let y=1;y<height;y+=4) context.fillRect(0,y,width,1);
    // Grain is intentionally subdued: atmosphere without flashing the viewport.
    for(let i=0;i<45;i++) {
      const x=(seededNoise(i,reducedMotion.matches ? 0 : Math.floor(time/90))*width)|0;
      const y=(seededNoise(i+100,reducedMotion.matches ? 0 : Math.floor(time/90))*height)|0;
      context.fillStyle='rgba(222,224,186,.06)'; context.fillRect(x,y,1,1);
    }
    const own=room.players.find(p=>p.id===room.ownId),scareId=own?.scareId??0;
    if(scareId!==lastScare){lastScare=scareId;if(scareId>0&&(own?.scareUntil??0)>(room.serverNow??Date.now())&&!player.reduceScares&&!reducedMotion.matches)scareAt=time;}
    const scareAge=time-scareAt;
    if(scareAge>=0&&scareAge<750&&!player.reduceScares&&!reducedMotion.matches){const appear=Math.min(1,scareAge/75),fade=Math.min(1,(750-scareAge)/230);context.save();context.globalAlpha=appear*fade*.94;const h=height*(.79+Math.min(1,scareAge/150)*.18),w=h*.67;context.translate(width*.5,height*.51);context.rotate(-.12+Math.sin(time*.025)*.018);context.drawImage(scareImage,-w/2,-h/2,w,h);context.restore();}
    context.strokeStyle = 'rgba(215,225,192,.48)'; context.lineWidth = 1;
    context.beginPath(); context.moveTo(width/2-4,height/2); context.lineTo(width/2-2,height/2); context.moveTo(width/2+2,height/2); context.lineTo(width/2+4,height/2); context.moveTo(width/2,height/2-4); context.lineTo(width/2,height/2-2); context.moveTo(width/2,height/2+2); context.lineTo(width/2,height/2+4); context.stroke();
  }

  return {render,resize,destroy(){disposed=true;suits.clear();positions.clear();}};
}

// The world simulation uses square cells. Rendering them at two metres gives
// the corridors human proportions without changing multiplayer coordinates.
const WORLD_SCALE = 2;
const WALL_HEIGHT = 2.72;
type WebSprite = {group:THREE.Group; x:number; z:number; name?:string; downed?:boolean};
type CreatureRig={spine:THREE.Group;head:THREE.Group;jaw:THREE.Group;arms:THREE.Group[];legs:THREE.Group[]};
type CreatureSprite=WebSprite&{yaw:number;stride:number;rig:CreatureRig};

function richTexture(kind:'wall'|'carpet'|'ceiling'): THREE.CanvasTexture {
  const width=512,height=kind==='wall'?768:512;
  const canvas=makeCanvas(width,height),ctx=canvas.getContext('2d')!;
  const image=ctx.createImageData(width,height);
  const base=kind==='wall'?[175,158,104]:kind==='carpet'?[106,95,57]:[179,179,154];
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const n=seededNoise(x,y);
    const weave=kind==='carpet'?((x%4===0?-5:0)+(y%5===0?5:0)):0;
    const grain=(n-.5)*(kind==='carpet'?25:12)+weave;
    const i=(y*width+x)*4;
    image.data[i]=base[0]+grain;image.data[i+1]=base[1]+grain;image.data[i+2]=base[2]+grain*.75;image.data[i+3]=255;
  }
  ctx.putImageData(image,0,0);
  if(kind==='wall'){
    for(let x=0;x<512;x+=32){
      ctx.fillStyle='rgba(92,90,45,.12)';ctx.fillRect(x,0,1,height);ctx.fillRect(x+3,0,1,height);
      for(let y=0;y<height;y+=52){
        const yy=y+(Math.floor(x/32)%2)*26;
        ctx.strokeStyle='rgba(91,94,43,.23)';ctx.lineWidth=.9;
        for(let j=0;j<3;j++){
          ctx.beginPath();ctx.moveTo(x+17,yy+28);ctx.quadraticCurveTo(x+3+j*3,yy+16,x+17,yy+4+j*3);ctx.quadraticCurveTo(x+31-j*3,yy+16,x+17,yy+28);ctx.stroke();
        }
        ctx.fillStyle='rgba(76,80,36,.2)';ctx.fillRect(x+16,yy+29,2,3);
      }
    }
    // Uneven old paste, tiny water marks and a darkened lower edge.
    for(let i=0;i<13;i++){
      const x=seededNoise(i,15)*width,y=seededNoise(i,63)*height,r=30+seededNoise(i,8)*85;
      const g=ctx.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,'rgba(78,68,35,.10)');g.addColorStop(1,'rgba(78,68,35,0)');ctx.fillStyle=g;ctx.fillRect(0,0,width,height);
    }
    const damp=ctx.createLinearGradient(0,height*.68,0,height);damp.addColorStop(0,'rgba(52,48,23,0)');damp.addColorStop(1,'rgba(52,48,23,.2)');ctx.fillStyle=damp;ctx.fillRect(0,0,width,height);
  }else if(kind==='carpet'){
    for(let y=0;y<height;y+=32)for(let x=0;x<width;x+=32){
      ctx.strokeStyle='rgba(155,141,82,.12)';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(x,y+16);ctx.lineTo(x+16,y+5);ctx.lineTo(x+32,y+16);ctx.lineTo(x+16,y+27);ctx.closePath();ctx.stroke();
    }
    for(let i=0;i<6;i++){
      const x=seededNoise(i,46)*width,y=seededNoise(i,87)*height;
      const g=ctx.createRadialGradient(x,y,5,x,y,60);g.addColorStop(0,'rgba(39,37,17,.09)');g.addColorStop(1,'rgba(39,37,17,0)');ctx.fillStyle=g;ctx.fillRect(0,0,width,height);
    }
  }else{
    ctx.fillStyle='#727765';ctx.fillRect(0,0,512,5);ctx.fillRect(0,0,5,512);
    ctx.fillStyle='#d2d1b9';ctx.fillRect(5,5,507,2);ctx.fillRect(5,5,2,507);
    for(let i=0;i<850;i++){const x=seededNoise(i,1)*512,y=seededNoise(i,2)*512;ctx.fillStyle='rgba(66,71,58,.17)';ctx.fillRect(x,y,1+seededNoise(i,3),1);}
  }
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.anisotropy=4;
  return texture;
}

function contactTexture():THREE.CanvasTexture{
  const canvas=makeCanvas(128,128),ctx=canvas.getContext('2d')!;
  const g=ctx.createRadialGradient(64,64,8,64,64,64);g.addColorStop(0,'rgba(0,0,0,.55)');g.addColorStop(.4,'rgba(0,0,0,.28)');g.addColorStop(1,'rgba(0,0,0,0)');ctx.fillStyle=g;ctx.fillRect(0,0,128,128);
  return new THREE.CanvasTexture(canvas);
}

function textTexture(text:string,color='#e0edc7',background='rgba(16,25,19,.75)'):THREE.CanvasTexture{
  const canvas=makeCanvas(512,128),ctx=canvas.getContext('2d')!;
  ctx.fillStyle=background;ctx.beginPath();ctx.roundRect(12,18,488,92,12);ctx.fill();
  ctx.font='600 54px system-ui, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=color;ctx.fillText(text,256,65,460);
  const t=new THREE.CanvasTexture(canvas);t.colorSpace=THREE.SRGBColorSpace;return t;
}

export function createRenderer(canvas:HTMLCanvasElement){
  let renderer:THREE.WebGLRenderer;
  try{renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'});}
  catch{return createRaycasterFallback(canvas);}
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=.92;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.setClearColor('#080b09');
  const scene=new THREE.Scene();scene.background=new THREE.Color('#080b09');scene.fog=new THREE.FogExp2('#080b09',.061);
  const camera=new THREE.PerspectiveCamera(76,1,.045,90);scene.add(camera);
  const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
  const world=new THREE.Group(),actors=new THREE.Group();scene.add(world,actors);
  const ambient=new THREE.HemisphereLight('#c5c0a1','#202b23',.19);scene.add(ambient);
  const fill=new THREE.DirectionalLight('#9eac94',.04);fill.position.set(8,13,5);scene.add(fill);
  const flashlight=new THREE.SpotLight('#e9ecd4',48,19,.39,.72,1.65);
  flashlight.castShadow=true;
  flashlight.shadow.mapSize.set(1024,1024);
  flashlight.shadow.camera.near=.1;flashlight.shadow.camera.far=24;
  flashlight.shadow.bias=-.00035;flashlight.shadow.normalBias=.035;
  scene.add(flashlight,flashlight.target);
  const cameraFill=new THREE.PointLight('#c6c8ac',.15,3,1.7);scene.add(cameraFill);
  const ceilingLights=Array.from({length:3},()=>{const l=new THREE.PointLight('#d5d0a3',1.25,6.8,1.9);scene.add(l);return l;});
  const textures=[richTexture('wall'),richTexture('carpet'),richTexture('ceiling'),contactTexture()];
  const [wallTexture,carpetTexture,ceilingTexture,shadowTexture]=textures;
  const maxAnisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());textures.forEach(t=>t.anisotropy=maxAnisotropy);
  const wallMaterial=new THREE.MeshStandardMaterial({map:wallTexture,bumpMap:wallTexture,bumpScale:.012,roughness:1,color:'#c9bc8c'});
  const carpetMaterial=new THREE.MeshStandardMaterial({map:carpetTexture,bumpMap:carpetTexture,bumpScale:.013,roughness:1});
  const ceilingMaterial=new THREE.MeshStandardMaterial({map:ceilingTexture,roughness:1,color:'#c9ccb3',side:THREE.DoubleSide});
  const trimMaterial=new THREE.MeshStandardMaterial({color:'#827344',roughness:.86});
  const metalMaterial=new THREE.MeshStandardMaterial({color:'#454d48',roughness:.67,metalness:.36});
  const darkMetal=new THREE.MeshStandardMaterial({color:'#202a25',roughness:.65,metalness:.3});
  const lampFrame=new THREE.MeshStandardMaterial({color:'#c1c2a9',roughness:.6,metalness:.3});
  const tubeMaterial=new THREE.MeshStandardMaterial({color:'#fffce8',emissive:'#fff3be',emissiveIntensity:.9,roughness:.4});
  const warningMaterial=new THREE.MeshStandardMaterial({color:'#d7b54a',roughness:.8});
  const shadowMaterial=new THREE.MeshBasicMaterial({map:shadowTexture,transparent:true,depthWrite:false,toneMapped:false});
  const materials:THREE.Material[]=[wallMaterial,carpetMaterial,ceilingMaterial,trimMaterial,metalMaterial,darkMetal,lampFrame,tubeMaterial,warningMaterial,shadowMaterial];
  const geometries:THREE.BufferGeometry[]=[];
  const track=<T extends THREE.BufferGeometry>(g:T):T=>{geometries.push(g);return g;};
  const box=track(new THREE.BoxGeometry(1,1,1));
  const cylinder=track(new THREE.CylinderGeometry(1,1,1,12));
  const sphere=track(new THREE.SphereGeometry(1,14,12));
  const capsule=track(new THREE.CapsuleGeometry(.1,.3,4,10));
  const contactPlane=track(new THREE.PlaneGeometry(1,1));
  const playerMeshes=new Map<string,WebSprite>();
  const monsterMeshes=new Map<string,CreatureSprite>();
  const generators=new Map<string,{group:THREE.Group;led:THREE.MeshStandardMaterial;screen:THREE.MeshStandardMaterial;spin:THREE.Group;steps:THREE.MeshStandardMaterial[]}>();
  const taskMeshes=new Map<string,{group:THREE.Group;glow:THREE.MeshStandardMaterial}>();
  let lightLevel=1,calmLight=1,lastScare=-1,scareAt=-10000;
  const viewForward=new THREE.Vector3(),viewRight=new THREE.Vector3();
  let exitIndicator:THREE.MeshStandardMaterial|null=null;
  let exitDoor:THREE.Group|null=null;
  let lastGrid='',lastFrame=0,disposed=false;
  let lampPositions:THREE.Vector3[]=[];
  let aspect=1,baseFov=76,pressure=0;
  const matrix=new THREE.Matrix4();
  const color=new THREE.Color();

  function mesh(parent:THREE.Object3D,geometry:THREE.BufferGeometry,material:THREE.Material,x:number,y:number,z:number,sx:number,sy:number,sz:number){
    const m=new THREE.Mesh(geometry,material);m.position.set(x,y,z);m.scale.set(sx,sy,sz);m.castShadow=geometry!==contactPlane&&material!==tubeMaterial;m.receiveShadow=true;parent.add(m);return m;
  }
  function newMaterial(parameters:THREE.MeshStandardMaterialParameters){const m=new THREE.MeshStandardMaterial(parameters);materials.push(m);return m;}
  function contact(parent:THREE.Object3D,width:number,depth:number){const s=mesh(parent,contactPlane,shadowMaterial,0,.012,0,width,depth,1);s.rotation.x=-Math.PI/2;}
  function label(parent:THREE.Object3D,text:string,y:number,width=1.25){
    const t=textTexture(text);textures.push(t);
    const material=new THREE.SpriteMaterial({map:t,transparent:true,depthTest:true,depthWrite:false,toneMapped:false});materials.push(material);
    const sprite=new THREE.Sprite(material);sprite.position.y=y;sprite.scale.set(width,width/4,1);parent.add(sprite);return sprite;
  }
  function pipe(parent:THREE.Object3D,from:THREE.Vector3,to:THREE.Vector3,radius:number,material:THREE.Material){
    const midpoint=from.clone().add(to).multiplyScalar(.5),length=from.distanceTo(to);
    const m=mesh(parent,cylinder,material,midpoint.x,midpoint.y,midpoint.z,radius,length,radius);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),to.clone().sub(from).normalize());return m;
  }
  function createGenerator(machine:Machine,index:number){
    const group=new THREE.Group();world.add(group);group.position.set(machine.x*WORLD_SCALE,0,machine.z*WORLD_SCALE);
    group.rotation.y=(index%4)*Math.PI/2;contact(group,1.6,1.3);
    mesh(group,box,darkMetal,0,.12,0,1.05,.16,.7);
    mesh(group,box,metalMaterial,0,.67,0,.83,.98,.56);
    mesh(group,box,lampFrame,0,1.19,0,.9,.07,.63);
    mesh(group,box,darkMetal,0,.8,.292,.62,.38,.025);
    const led=newMaterial({color:'#d9ad4c',emissive:'#d98c28',emissiveIntensity:.9,roughness:.4});
    const screen=newMaterial({color:'#182c24',emissive:'#253c20',emissiveIntensity:.4,roughness:.3});
    mesh(group,box,screen,0,.84,.311,.5,.22,.015);
    mesh(group,sphere,led,.29,1.08,.292,.029,.029,.018);
    const steps:THREE.MeshStandardMaterial[]=[];
    for(let i=0;i<3;i++){const step=newMaterial({color:"#394239",emissive:"#0a130c",emissiveIntensity:.6});steps.push(step);mesh(group,box,step,-.17+i*.17,.86,.325,.12,.035,.01);}
    mesh(group,box,warningMaterial,-.19,.51,.297,.25,.17,.015);
    const signTexture=textTexture('⚡','#1c2517','#d6b94d');textures.push(signTexture);const signMat=new THREE.MeshBasicMaterial({map:signTexture,toneMapped:false});materials.push(signMat);
    mesh(group,contactPlane,signMat,-.19,.51,.31,.26,.15,1);
    const switchMat=newMaterial({color:'#92543b',roughness:.5});
    const knob=mesh(group,cylinder,switchMat,.2,.52,.325,.085,.05,.085);knob.rotation.x=Math.PI/2;
    for(let i=0;i<7;i++)mesh(group,box,darkMetal,-.28+i*.09,.3,.296,.045,.13,.014);
    for(const side of [-1,1]){
      pipe(group,new THREE.Vector3(side*.38,.12,.02),new THREE.Vector3(side*.38,1.36,.02),.023,darkMetal);
    }
    pipe(group,new THREE.Vector3(-.38,1.36,.02),new THREE.Vector3(.38,1.36,.02),.024,darkMetal);
    const fan=new THREE.Group();group.add(fan);fan.position.set(.435,.73,0);fan.rotation.z=Math.PI/2;
    for(let i=0;i<4;i++){const blade=mesh(fan,box,darkMetal,0,0,0,.09,.012,.38);blade.rotation.y=i*Math.PI/4;}
    const id=machine.id??`generator-${index}`;generators.set(id,{group,led,screen,spin:fan,steps});
    label(group,`电源 0${index+1}`,1.82,.9);
    if(machine.sequence)label(group,`顺序 ${machine.sequence.map(n=>n+1).join(" · ")}`,1.53,1.05);
  }
  function createExit(point:Point,grid:string[]){
    const group=new THREE.Group();world.add(group);group.position.set(point.x*WORLD_SCALE,0,point.z*WORLD_SCALE);
    const gx=Math.floor(point.x),gz=Math.floor(point.z);
    const sides=[[0,-1,0],[1,0,-Math.PI/2],[0,1,Math.PI],[-1,0,Math.PI/2]];
    const side=sides.find(([dx,dz])=>grid[gz+dz]?.[gx+dx]==='#')??sides[0];
    group.position.x+=side[0]*.7;group.position.z+=side[1]*.7;group.rotation.y=side[2];
    mesh(group,box,darkMetal,-.8,1.25,0,.13,2.5,.19);mesh(group,box,darkMetal,.8,1.25,0,.13,2.5,.19);mesh(group,box,darkMetal,0,2.46,0,1.72,.12,.19);
    const door=new THREE.Group();group.add(door);mesh(door,box,metalMaterial,0,1.15,0,1.48,2.25,.1);
    mesh(door,box,darkMetal,0,1.72,.07,.58,.38,.02);
    const glass=newMaterial({color:'#2f493d',metalness:.25,roughness:.2});mesh(door,box,glass,0,1.72,.085,.48,.28,.02);
    mesh(door,box,lampFrame,0,1.03,.12,1.18,.055,.06);
    exitIndicator=newMaterial({color:'#c4b671',emissive:'#7c3d12',emissiveIntensity:.6,roughness:.4});
    mesh(group,box,exitIndicator,0,2.61,.035,.95,.25,.1);
    const exitText=textTexture('EXIT  出口','#f0ffde','rgba(11,45,25,1)');textures.push(exitText);const exitTextMat=new THREE.MeshBasicMaterial({map:exitText,toneMapped:false});materials.push(exitTextMat);mesh(group,contactPlane,exitTextMat,0,2.61,.09,.89,.23,1);
    exitDoor=door;
  }
  function buildWorld(room:RenderRoom){
    const data=worldData(room),grid=data.grid;
    while(world.children.length)world.remove(world.children[0]);generators.clear();taskMeshes.clear();lampPositions=[];exitIndicator=null;exitDoor=null;
    for(const s of playerMeshes.values())actors.remove(s.group);for(const s of monsterMeshes.values())actors.remove(s.group);playerMeshes.clear();monsterMeshes.clear();
    const rows=grid.length,columns=grid[0]?.length??rows;
    const wallCells:Point[]=[];
    for(let z=0;z<rows;z++)for(let x=0;x<columns;x++){
      if(grid[z][x]==='#'||grid[z][x]==='1'){
        // Internal invisible wall blocks need no draw instances.
        if([[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dz])=>grid[z+dz]?.[x+dx]==='.'))wallCells.push({x:x+.5,z:z+.5});
      }else if((x+z*3)%5===0)lampPositions.push(new THREE.Vector3((x+.5)*WORLD_SCALE,WALL_HEIGHT-.12,(z+.5)*WORLD_SCALE));
    }
    const wallGeometry=track(new THREE.BoxGeometry(WORLD_SCALE,WALL_HEIGHT,WORLD_SCALE));
    const walls=new THREE.InstancedMesh(wallGeometry,wallMaterial,wallCells.length);walls.castShadow=true;walls.receiveShadow=true;world.add(walls);
    const trimGeometry=track(new THREE.BoxGeometry(WORLD_SCALE+.018,.135,WORLD_SCALE+.018));
    const trim=new THREE.InstancedMesh(trimGeometry,trimMaterial,wallCells.length);world.add(trim);
    wallCells.forEach((cell,i)=>{
      matrix.makeTranslation(cell.x*WORLD_SCALE,WALL_HEIGHT/2,cell.z*WORLD_SCALE);walls.setMatrixAt(i,matrix);
      const variation=.9+seededNoise(Math.floor(cell.x),Math.floor(cell.z))*.13;color.setRGB(variation,variation*.98,variation*.9);walls.setColorAt(i,color);
      matrix.makeTranslation(cell.x*WORLD_SCALE,.068,cell.z*WORLD_SCALE);trim.setMatrixAt(i,matrix);
    });
    walls.instanceMatrix.needsUpdate=true;trim.instanceMatrix.needsUpdate=true;
    carpetTexture.repeat.set(columns,rows);ceilingTexture.repeat.set(columns*2,rows*2);
    const floor=mesh(world,contactPlane,carpetMaterial,columns,0,rows,columns*WORLD_SCALE,rows*WORLD_SCALE,1);floor.rotation.x=-Math.PI/2;
    const ceiling=mesh(world,contactPlane,ceilingMaterial,columns,WALL_HEIGHT,rows,columns*WORLD_SCALE,rows*WORLD_SCALE,1);ceiling.rotation.x=Math.PI/2;
    const panelCount=lampPositions.length;
    const frameGeometry=track(new THREE.BoxGeometry(.55,.045,1.08));
    const panelGeometry=track(new THREE.BoxGeometry(.43,.022,.94));
    const frames=new THREE.InstancedMesh(frameGeometry,lampFrame,panelCount),panels=new THREE.InstancedMesh(panelGeometry,tubeMaterial,panelCount);world.add(frames,panels);
    lampPositions.forEach((p,i)=>{
      matrix.makeRotationY(i%2?Math.PI/2:0);matrix.setPosition(p);frames.setMatrixAt(i,matrix);
      const lightPosition=p.clone();lightPosition.y-=.03;matrix.setPosition(lightPosition);panels.setMatrixAt(i,matrix);
    });
    frames.instanceMatrix.needsUpdate=true;panels.instanceMatrix.needsUpdate=true;
    data.generators.forEach(createGenerator);if(data.exit)createExit(data.exit,grid);
  }
  function createPlayer(p:SpritePlayer):WebSprite{
    const group=new THREE.Group();actors.add(group);
    const suitColor=typeof p.color==='string'?p.color:suitColors[(p.color??0)%4];
    const suit=newMaterial({color:suitColor,roughness:.92});const rubber=newMaterial({color:'#222d2a',roughness:.85});
    const visor=newMaterial({color:'#1b393c',roughness:.18,metalness:.52});
    const body=mesh(group,capsule,suit,0,.99,0,2.05,1.35,1.65);
    mesh(group,sphere,suit,0,1.49,0,.225,.25,.19);
    mesh(group,box,visor,0,1.5,.172,.285,.145,.055);
    mesh(group,sphere,rubber,0,1.36,.173,.076,.07,.055);
    for(const side of [-1,1]){
      const leg=mesh(group,capsule,suit,side*.12,.44,0,.82,1.35,.84);
      mesh(group,box,rubber,side*.12,.07,.045,.19,.14,.31);
      const arm=mesh(group,capsule,suit,side*.27,1.0,0,.65,1.13,.65);arm.rotation.z=side*.14;
      mesh(group,sphere,rubber,side*.31,.7,0,.075,.09,.07);
      mesh(group,box,rubber,side*.13,1.05,.165,.038,.42,.03);
      leg.userData.leg=side;arm.userData.arm=side;
    }
    mesh(group,box,lampFrame,0,1.15,.2,.12,.09,.04);mesh(group,sphere,tubeMaterial,0,1.15,.228,.025,.025,.009);
    mesh(group,box,rubber,0,.88,.17,.38,.045,.025);
    body.userData.torso=true;contact(group,.9,.7);label(group,p.name,1.99,1.1);
    return {group,x:p.x,z:p.z,name:p.name};
  }
  const faceTexture=new THREE.CanvasTexture(creatureFace());faceTexture.colorSpace=THREE.SRGBColorSpace;textures.push(faceTexture);
  const clothTexture=creatureCloth();textures.push(clothTexture);
  const creatureSkin=newMaterial({map:clothTexture,bumpMap:clothTexture,bumpScale:.028,color:'#c6ceba',roughness:.57,metalness:.03,emissive:'#405043',emissiveIntensity:.13});
  const creatureBone=newMaterial({color:'#515c4d',roughness:.78,emissive:'#29382b',emissiveIntensity:.06});
  const creatureVoid=newMaterial({color:'#020806',roughness:.37});
  const creatureFaceMaterial=newMaterial({map:faceTexture,transparent:true,alphaTest:.06,color:'#aeb69f',emissiveMap:faceTexture,emissive:'#434c3c',emissiveIntensity:.045,roughness:.78,side:THREE.FrontSide});
  const eyeGlimmer=new THREE.MeshBasicMaterial({color:'#9fb09a',toneMapped:false});materials.push(eyeGlimmer);
  // Geometry is assembled once for each cached creature, then only group transforms animate.
  function part(base:THREE.BufferGeometry,at:number[],size:number[],rotation:number[]=[0,0,0]):THREE.BufferGeometry{
    const g=base.clone();g.scale(size[0],size[1],size[2]);g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rotation[0],rotation[1],rotation[2])));g.translate(at[0],at[1],at[2]);return g;
  }
  function limb(from:number[],to:number[],radius:number):THREE.BufferGeometry{
    const a=new THREE.Vector3(...from),b=new THREE.Vector3(...to),delta=b.clone().sub(a),middle=a.clone().add(b).multiplyScalar(.5);
    const g=cylinder.clone();g.scale(radius,delta.length(),radius);g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),delta.normalize()));g.translate(middle.x,middle.y,middle.z);return g;
  }
  function combined(parent:THREE.Object3D,parts:THREE.BufferGeometry[],material:THREE.Material):THREE.Mesh{
    const merged=mergeGeometries(parts,false);parts.forEach(g=>g.dispose());if(!merged)throw new Error('Creature geometry could not be assembled.');return mesh(parent,track(merged),material,0,0,0,1,1,1);
  }
  function createMonster(p:RenderEnemy):CreatureSprite{
    const group=new THREE.Group();actors.add(group);const yaw=Math.PI/2-(p.yaw??0);group.rotation.y=yaw;
    const spine=new THREE.Group();group.add(spine);spine.position.y=1.28;
    const bodyParts=[part(sphere,[0,.02,-.035],[.245,.47,.165],[0,0,-.10]),part(sphere,[-.14,.39,-.035],[.17,.15,.145],[0,0,.17]),part(sphere,[.18,.30,-.04],[.155,.13,.13],[0,0,-.21]),part(sphere,[-.02,-.29,-.025],[.16,.20,.13],[0,0,.13]),limb([0,-.39,-.01],[.02,.46,-.025],.065)];
    for(let i=0;i<5;i++){const strip=new THREE.Shape();const xx=-.215+i*.09;strip.moveTo(xx,-.16);strip.lineTo(xx+.07,-.19);strip.lineTo(xx+.06,-.64-(i%2)*.08);strip.lineTo(xx+.025,-.53);strip.lineTo(xx,-.70+(i%3)*.08);strip.closePath();const rag=new THREE.ShapeGeometry(strip);rag.translate(0,0,.125);bodyParts.push(rag);}
    combined(spine,bodyParts,creatureSkin);
    const ribs:THREE.BufferGeometry[]=[];
    for(let i=0;i<4;i++){const y=.27-i*.14,w=.225-i*.016;for(const side of[-1,1]){const skew=side*(i%2?.028:-.014);ribs.push(limb([side*.025,y+skew,.163],[side*w*.65,y-.027,.157],.007));ribs.push(limb([side*w*.65,y-.027,.157],[side*w,y-.08-skew,.065],.006));}}
    ribs.push(limb([.015,-.29,.164],[.008,.37,.168],.008));
    ribs.push(limb([.005,.41,-.015],[.077,.64,.007],.044));ribs.push(limb([.077,.64,.007],[.033,.79,.055],.037));
    for(let i=0;i<4;i++)ribs.push(part(sphere,[.035+i*.009,.48+i*.07,.013],[.046,.02,.042],[0,0,-.2]));
    combined(spine,ribs,creatureBone);
    const head=new THREE.Group();spine.add(head);head.position.set(.035,.99,.055);head.rotation.z=-.34;
    mesh(head,sphere,creatureSkin,-.006,.005,-.018,.183,.34,.16).rotation.z=.08;
    const mask=track(new THREE.PlaneGeometry(.36,.64,12,18));const pos=mask.getAttribute('position');
    for(let i=0;i<pos.count;i++){const x=pos.getX(i),y=pos.getY(i),nx=x/.18;const cheek=.035*(1-nx*nx);const hollow=.025*Math.exp(-Math.pow((y+.13)/.13,2))*Math.exp(-Math.pow(x/.08,2));pos.setZ(i,.14+cheek-hollow);pos.setX(i,x+Math.sin((y+.33)*6)*.012);}mask.computeVertexNormals();
    mesh(head,mask,creatureFaceMaterial,0,0,0,1,1,1);
    combined(head,[part(sphere,[-.067,.117,.159],[.035,.011,.015],[0,0,-.21]),part(sphere,[.065,.142,.157],[.023,.017,.015],[0,0,.29])],creatureVoid);
    combined(head,[part(sphere,[-.059,.118,.176],[.0025,.0023,.002]),part(sphere,[.064,.144,.176],[.0021,.0024,.002])],eyeGlimmer);
    const jaw=new THREE.Group();head.add(jaw);jaw.position.set(.008,-.11,.12);
    combined(jaw,[limb([-.066,.01,0],[-.058,-.13,.018],.012),limb([-.058,-.13,.018],[-.008,-.21,.008],.014),limb([-.008,-.21,.008],[.045,-.14,.01],.013),limb([.045,-.14,.01],[.064,.018,-.005],.010)],creatureBone);
    const arms:THREE.Group[]=[],legs:THREE.Group[]=[];
    for(const side of[-1,1]){
      const leg=new THREE.Group();group.add(leg);leg.position.set(side*.115,.91,0);legs.push(leg);
      combined(leg,[limb([0,0,0],[side*.072,-.43,-.09],.060),limb([side*.072,-.43,-.09],[side*.12,-.85,.08],.037),part(sphere,[side*.072,-.43,-.09],[.066,.087,.058]),part(box,[side*.12,-.87,.17],[.125,.075,.32],[0,side*.16,0])],creatureSkin);
      const arm=new THREE.Group();spine.add(arm);arm.position.set(side*.255,side<0?.40:.33,-.008);arms.push(arm);
      const long=side<0,elbow=[side*.14,long?-.57:-.47,.03],wrist=[side*.24,long?-1.25:-1.02,.12];
      const pieces=[limb([0,0,0],elbow,long?.061:.053),part(sphere,[side*.066,long?-.27:-.23,.01],[.080,long?.30:.25,.066],[0,0,side*.20]),limb(elbow,wrist,long?.040:.034),part(sphere,[side*.20,long?-.85:-.72,.075],[.060,long?.25:.20,.049],[0,0,side*.12]),part(sphere,elbow,[.068,.078,.059]),part(sphere,wrist,[.062,.082,.047])];
      for(let finger=0;finger<4;finger++){const start=[wrist[0]+side*(finger-1.5)*.024,wrist[1]-.03,wrist[2]+(finger-1.5)*.021];const mid=[start[0]+side*(.035+finger*.008),start[1]-(long?.22:.16)+Math.abs(finger-1.3)*.025,start[2]+.06];const tip=[mid[0]-side*.025,mid[1]-.055,mid[2]+.045];pieces.push(limb(start,mid,.011),limb(mid,tip,.007));}
      combined(arm,pieces,creatureSkin);
    }
    contact(group,.92,.76);return{group,x:p.x,z:p.z,yaw,stride:0,rig:{spine,head,jaw,arms,legs}};
  }
  function createPickup(id:string,point:Point,kind:'fuse'|'keycard'){
    const group=new THREE.Group();world.add(group);group.position.set(point.x*WORLD_SCALE,.08,point.z*WORLD_SCALE);
    const accent=kind==='fuse'?'#7ad8d4':'#e3c775';
    const glow=newMaterial({color:accent,emissive:accent,emissiveIntensity:.8,roughness:.4});
    const item=new THREE.Group();group.add(item);item.position.y=.16;item.userData.pickup=true;
    if(kind==='fuse'){
      item.rotation.z=.55;
      const glass=newMaterial({color:'#91b8ae',transparent:true,opacity:.55,roughness:.18,metalness:.15});
      mesh(item,cylinder,glass,0,0,0,.065,.32,.065);
      mesh(item,cylinder,lampFrame,0,-.18,0,.073,.07,.073);mesh(item,cylinder,lampFrame,0,.18,0,.073,.07,.073);
      pipe(item,new THREE.Vector3(0,-.13,0),new THREE.Vector3(.014,.13,0),.012,glow);
    }else{
      item.rotation.x=-.85;mesh(item,box,lampFrame,0,0,0,.42,.27,.018);
      mesh(item,box,darkMetal,0,.04,.012,.42,.065,.01);mesh(item,box,glow,-.12,-.065,.014,.08,.06,.012);
      for(let i=0;i<3;i++)mesh(item,box,darkMetal,.06,-.04-i*.035,.014,.16-i*.035,.012,.012);
    }
    const marker=mesh(group,box,glow,0,.68,0,.065,.065,.065);marker.rotation.z=Math.PI/4;marker.userData.marker=true;
    label(group,kind==='fuse'?'保险丝':'门禁卡',.95,.78);
    taskMeshes.set(id,{group,glow});return {group,glow};
  }
  // A camera child: its movement never alters simulation coordinates or view angles.
  const torch=new THREE.Group();camera.add(torch);torch.position.set(.21,-.27,-.52);torch.rotation.set(-.08,-.08,-.17);
  // Fixed, subdued housing tones prevent the forward beam illuminating its own barrel.
  const torchBody=new THREE.MeshBasicMaterial({color:'#28362c',toneMapped:false});
  const torchRing=new THREE.MeshBasicMaterial({color:'#52614f',toneMapped:false});
  const torchGrip=new THREE.MeshBasicMaterial({color:'#16221c',toneMapped:false});
  const lens=new THREE.MeshBasicMaterial({color:'#788976',toneMapped:false});materials.push(torchBody,torchRing,torchGrip,lens);
  const barrel=mesh(torch,cylinder,torchBody,0,0,0,.037,.25,.037);barrel.rotation.x=Math.PI/2;
  const rim=mesh(torch,cylinder,torchRing,0,0,-.15,.057,.075,.057);rim.rotation.x=Math.PI/2;
  const glass=mesh(torch,cylinder,lens,0,0,-.19,.044,.008,.044);glass.rotation.x=Math.PI/2;
  for(let i=0;i<4;i++){const grip=mesh(torch,cylinder,torchGrip,0,0,.025+i*.02,.04,.009,.04);grip.rotation.x=Math.PI/2;}
  const glove=new THREE.MeshBasicMaterial({color:'#27392c',toneMapped:false});materials.push(glove);
  mesh(torch,capsule,glove,.027,-.048,.053,.45,.42,.43).rotation.z=-.35;
  torch.traverse(o=>{if(o instanceof THREE.Mesh){o.castShadow=false;o.receiveShadow=false;}});
  const scareMaterial=new THREE.MeshBasicMaterial({map:faceTexture,transparent:true,opacity:0,depthTest:false,depthWrite:false,toneMapped:false,color:'#b8bba8'});materials.push(scareMaterial);
  const scareFace=new THREE.Mesh(contactPlane,scareMaterial);scareFace.position.set(0,.015,-.68);scareFace.scale.set(.60,.90,1);scareFace.renderOrder=1000;scareFace.visible=false;camera.add(scareFace);
  const pressureCanvas=makeCanvas(128,128),pressureContext=pressureCanvas.getContext('2d')!;
  const edge=pressureContext.createRadialGradient(64,62,27,64,62,83);edge.addColorStop(0,'rgba(0,0,0,0)');edge.addColorStop(.45,'rgba(0,3,2,.12)');edge.addColorStop(1,'rgba(0,3,2,.72)');pressureContext.fillStyle=edge;pressureContext.fillRect(0,0,128,128);
  const pressureTexture=new THREE.CanvasTexture(pressureCanvas);textures.push(pressureTexture);
  const pressureMaterial=new THREE.MeshBasicMaterial({map:pressureTexture,transparent:true,opacity:0,depthTest:false,depthWrite:false,toneMapped:false});materials.push(pressureMaterial);
  const pressureVeil=new THREE.Mesh(contactPlane,pressureMaterial);pressureVeil.position.z=-.30;pressureVeil.renderOrder=900;pressureVeil.visible=false;camera.add(pressureVeil);
  function resize(){
    if(disposed)return;const bounds=canvas.getBoundingClientRect();const width=Math.max(1,bounds.width||window.innerWidth),height=Math.max(1,bounds.height||window.innerHeight);
    const mobile=window.matchMedia('(pointer: coarse)').matches;
    const shadowSize=mobile?512:1024;
    if(flashlight.shadow.mapSize.x!==shadowSize){flashlight.shadow.mapSize.set(shadowSize,shadowSize);flashlight.shadow.map?.dispose();flashlight.shadow.map=null;}
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,mobile?1.5:2));renderer.setSize(width,height,false);
    aspect=width/height;camera.aspect=aspect;baseFov=aspect<.9?85:aspect>2?67:76;camera.fov=baseFov;camera.updateProjectionMatrix();
  }
  resize();
  function render({room,player,time,moving=false}:{room:RenderRoom;player:CameraPlayer;time:number;moving?:boolean}){
    if(disposed)return;
    const data=worldData(room),key=data.grid.join('|');if(!key)return;
    if(key!==lastGrid){buildWorld(room);lastGrid=key;}
    const dt=Math.min(.1,Math.max(.001,(time-lastFrame)/1000));lastFrame=time;
    const easing=1-Math.exp(-dt*12);
    const bob=reducedMotion.matches?0:moving?Math.sin(time*.010)*.028:Math.sin(time*.0012)*.006;
    camera.position.set(player.x*WORLD_SCALE,1.59+bob,player.z*WORLD_SCALE);
    const pitch=Math.max(-.65,Math.min(.65,player.pitch??0));
    camera.lookAt(camera.position.x+Math.cos(player.yaw)*Math.cos(pitch),1.59+bob+Math.sin(pitch)-.025,camera.position.z+Math.sin(player.yaw)*Math.cos(pitch));
    if(!reducedMotion.matches&&moving)camera.rotateZ(Math.sin(time*.005)*.003);
    const gentle=reducedMotion.matches||!!player.reduceScares;
    let pressureTarget=0;
    if(!gentle){
      const suspects=room.enemies??room.world?.enemies??(room.enemy?[room.enemy]:room.monster?[room.monster]:[]);
      const minForward=Math.cos(Math.atan(Math.tan(baseFov*Math.PI/360)*aspect)*.94);
      for(const enemy of suspects){
        if(enemy.active===false||enemy.mode==='dormant')continue;
        const dx=enemy.x-player.x,dz=enemy.z-player.z,distance=Math.hypot(dx,dz);if(distance<.01||distance>5.8)continue;
        const forward=(dx*Math.cos(player.yaw)+dz*Math.sin(player.yaw))/distance;
        if(forward<minForward||Math.abs(Math.atan2(.55,distance*WORLD_SCALE)-(player.pitch??0))>baseFov*Math.PI/360+.1||!clearSight(data.grid,player,enemy))continue;
        const motion=enemy.motion??(enemy.mode==='hunt'?'chase':'stalk');
        pressureTarget=Math.max(pressureTarget,Math.min(1,Math.pow(1-distance/5.8,1.2)*(motion==='rush'?1.15:motion==='windup'?1:motion==='chase'?.85:.35)));
      }
    }
    pressure+=(pressureTarget-pressure)*(1-Math.exp(-dt*(pressureTarget>pressure?4:2.5)));
    const targetFov=baseFov+(gentle?0:pressure*3.1);if(Math.abs(camera.fov-targetFov)>.01){camera.fov=targetFov;camera.updateProjectionMatrix();}
    if(!gentle&&pressure>.01)camera.rotateZ(pressure*(Math.sin(time*.028)+Math.sin(time*.047)*.35)*.0013);
    pressureVeil.visible=!gentle&&pressure>.015;pressureMaterial.opacity=pressure*.33;
    const veilHeight=Math.tan(camera.fov*Math.PI/360)*.30*2;pressureVeil.scale.set(veilHeight*aspect,veilHeight,1);

    lightLevel+=(directorLight(room,time,gentle)-lightLevel)*(1-Math.exp(-dt*6));
    const calmTarget=!room.director||room.director.stage==='quiet'?1:room.director.stage==='recovery'?.65:0;
    calmLight+=(calmTarget-calmLight)*(1-Math.exp(-dt*2.5));
    renderer.toneMappingExposure=.92+calmLight*.13;
    ambient.intensity=.032+lightLevel*.16+calmLight*.33;fill.intensity=.009+lightLevel*.032+calmLight*.115;
    tubeMaterial.emissiveIntensity=.015+lightLevel*.95;tubeMaterial.color.set(lightLevel<.1?'#30352c':'#d3d5b8');
    flashlight.visible=player.flashlight!==false;flashlight.intensity=48;
    camera.getWorldDirection(viewForward);viewRight.setFromMatrixColumn(camera.matrixWorld,0);
    flashlight.position.copy(camera.position).addScaledVector(viewRight,.16);flashlight.position.y-=.13;
    flashlight.target.position.copy(camera.position).addScaledVector(viewForward,10);
    cameraFill.position.copy(camera.position);cameraFill.position.y-=.4;cameraFill.intensity=flashlight.visible?.14:.035;
    torch.position.x=aspect<.9?.14:.21;torch.position.y=-.27+(gentle?0:moving?Math.sin(time*.010)*.009:Math.sin(time*.0011)*.002);
    lens.color.set(flashlight.visible?'#788976':'#202d26');
    const nearestLamps=[...lampPositions].sort((a,b)=>a.distanceToSquared(camera.position)-b.distanceToSquared(camera.position));
    ceilingLights.forEach((light,i)=>{const p=nearestLamps[i];light.visible=!!p;if(p){light.position.copy(p);light.position.y-=.1;light.intensity=(1.25+calmLight*.95)*lightLevel;}});
    const present=new Set<string>();
    for(const p of room.players){
      if(p.id===room.ownId||p.escaped||p.status==='escaped')continue;present.add(p.id);
      let avatar=playerMeshes.get(p.id);if(!avatar){avatar=createPlayer(p);playerMeshes.set(p.id,avatar);}
      if(Math.hypot(avatar.x-p.x,avatar.z-p.z)>3){avatar.x=p.x;avatar.z=p.z;}else{avatar.x+=(p.x-avatar.x)*easing;avatar.z+=(p.z-avatar.z)*easing;}
      const yaw=(p as SpritePlayer & {yaw?:number}).yaw??0;
      avatar.group.position.set(avatar.x*WORLD_SCALE,p.downed?.24:0,avatar.z*WORLD_SCALE);avatar.group.rotation.set(p.downed?-Math.PI/2:0,Math.PI/2-yaw,0);
      const walking=Math.hypot(avatar.x-p.x,avatar.z-p.z)>.02;
      for(const part of avatar.group.children){if(part.userData.leg)part.rotation.x=walking&&!reducedMotion.matches?Math.sin(time*.009)*.24*part.userData.leg:0;}
    }
    for(const [id,avatar]of playerMeshes)if(!present.has(id)){actors.remove(avatar.group);playerMeshes.delete(id);}
    const enemies=room.enemies??room.world?.enemies??(room.enemy?[room.enemy]:room.monster?[room.monster]:[]);
    const enemyPresent=new Set<string>();
    enemies.forEach((enemy,index)=>{
      if(enemy.active===false||enemy.mode==="dormant")return;const id=(enemy as Point & {id?:string}).id??`entity-${index}`;enemyPresent.add(id);
      let monster=monsterMeshes.get(id);if(!monster){monster=createMonster(enemy);monsterMeshes.set(id,monster);}monster.group.visible=true;
      const oldX=monster.x,oldZ=monster.z;
      monster.x+=(enemy.x-monster.x)*easing;monster.z+=(enemy.z-monster.z)*easing;
      const travel=Math.hypot(monster.x-oldX,monster.z-oldZ)*WORLD_SCALE;monster.stride+=travel*5.5;
      const targetYaw=enemy.yaw===undefined?(travel>.001?Math.atan2(monster.x-oldX,monster.z-oldZ):monster.yaw):Math.PI/2-enemy.yaw;
      monster.yaw+=Math.atan2(Math.sin(targetYaw-monster.yaw),Math.cos(targetYaw-monster.yaw))*(1-Math.exp(-dt*10));
      monster.group.position.set(monster.x*WORLD_SCALE,0,monster.z*WORLD_SCALE);monster.group.rotation.set(0,monster.yaw,0);
      const motion=enemy.motion??(enemy.mode==='hunt'?'chase':'stalk'),windup=motion==='windup',rush=motion==='rush',chase=motion==='chase',recover=motion==='recover';
      const charge=windup?Math.max(0,Math.min(1,1-((enemy.motionUntil??0)-(room.serverNow??Date.now()))/1200)):0;
      const blend=1-Math.exp(-dt*(gentle?5:11)),stride=monster.stride;
      const bucket=Math.floor(time/880),beat=(time%880)/880;
      const twitch=gentle?0:seededNoise(bucket,index+17)>.56&&beat<.18?Math.sin(beat/.18*Math.PI):0;
      const breath=gentle?0:Math.sin(time*(recover?.006:.0024));
      const rig=monster.rig,lean=windup?.58+charge*.18:rush?.86:chase?.31:recover?.24:.055;
      rig.spine.rotation.x+=(lean-rig.spine.rotation.x)*blend;
      rig.spine.rotation.z+=((-.045+(gentle?0:twitch*.065+Math.sin(stride*.5)*.016))-rig.spine.rotation.z)*blend;
      const height=1.28-(windup?.28:rush?.17:recover?.10:0)+(gentle?0:breath*.012+Math.sin(stride*2)*(chase?.018:.006));
      rig.spine.position.y+=(height-rig.spine.position.y)*blend;rig.spine.scale.x=1+breath*(recover?.035:.012);
      const targetHead=Math.atan2(player.x-monster.x,player.z-monster.z)-monster.yaw;
      const headTurn=Math.max(-.98,Math.min(.98,Math.atan2(Math.sin(targetHead),Math.cos(targetHead))));
      rig.head.rotation.y+=(headTurn-rig.head.rotation.y)*(1-Math.exp(-dt*6));
      rig.head.rotation.x+=((windup?-.39:rush?-.53:chase?-.12:.06)-rig.head.rotation.x)*blend;
      rig.head.rotation.z+=((-.34+(gentle?0:twitch*.15+breath*.025))-rig.head.rotation.z)*blend;
      rig.jaw.position.y=-.11-(rush?.025:windup?.014:0)-Math.max(0,breath)*.008;rig.jaw.rotation.x=rush?.17:.04;
      rig.arms.forEach((arm,i)=>{const side=i?1:-1;const swing=gentle?0:Math.sin(stride+side*1.2)*(chase?.32:.10);const reach=windup?.50+charge*.16:rush?-1.30+side*.16:recover?-.12:swing;
        arm.rotation.x+=(reach-arm.rotation.x)*blend;arm.rotation.z+=(side*(windup?.30:rush?.22:.08)-arm.rotation.z)*blend;
        arm.position.y=(i?.33:.40)+(gentle?0:(i?1:-1)*twitch*.065);});
      rig.legs.forEach((leg,i)=>{const side=i?1:-1;const step=windup?side*.39:rush?Math.sin(stride+side*.5)*.63:gentle?0:Math.sin(stride)*side*(chase?.37:.15);
        leg.rotation.x+=(step-leg.rotation.x)*blend;leg.rotation.z+=(side*(windup?.17:rush?.10:.025)-leg.rotation.z)*blend;});
    });
    for(const[id,monster]of monsterMeshes)if(!enemyPresent.has(id))monster.group.visible=false;
    data.generators.forEach((g,index)=>{
      const active=Boolean(g.active||g.powered||g.repaired);
      const model=generators.get(g.id??`generator-${index}`);if(!model)return;
      model.led.color.set(active?'#91efba':g.fuseInserted?'#8ad7db':'#e5c263');model.led.emissive.set(active?'#3ac977':g.fuseInserted?'#279da5':'#b97724');model.led.emissiveIntensity=active?1.1:.65;
      model.steps.forEach((step,i)=>{const complete=active||i<(g.progress??0);step.color.set(complete?'#a3e7be':g.fuseInserted?'#668a8d':'#625f40');step.emissive.set(complete?'#46bb7e':g.fuseInserted?'#183f43':'#231e0b');step.emissiveIntensity=complete?.9:.35;});
      model.screen.emissive.set(active?'#246c42':'#26351e');
      if(active&&!reducedMotion.matches)model.spin.rotation.y=time*.012;
    });
    const open=exitIsOpen(room,data.generators,data.exit);
    if(exitIndicator){exitIndicator.color.set(open?'#92efb6':'#b8aa70');exitIndicator.emissive.set(open?'#35d878':'#735b20');exitIndicator.emissiveIntensity=open?1.8:.6;}
    if(exitDoor)exitDoor.position.x+=((open?.56:0)-exitDoor.position.x)*.04;
    const availableTasks=new Set<string>();
    for(const item of room.world?.fuses??[]){if(item.used||item.takenBy!==null)continue;availableTasks.add(item.id);const task=taskMeshes.get(item.id)??createPickup(item.id,item,'fuse');task.group.visible=true;}
    const card=room.world?.keycard;if(card?.available&&!card.collected){availableTasks.add('keycard');const task=taskMeshes.get('keycard')??createPickup('keycard',card,'keycard');task.group.visible=true;}
    for(const[id,task]of taskMeshes){task.group.visible=availableTasks.has(id);if(task.group.visible){task.glow.emissiveIntensity=.75+(gentle?0:Math.sin(time*.0015)*.22);for(const part of task.group.children){if(part.userData.marker)part.rotation.y=time*.0005;if(part.userData.pickup)part.position.y=.16+(gentle?0:Math.sin(time*.0015)*.018);}}}
    const own=room.players.find(p=>p.id===room.ownId),scareId=own?.scareId??0;
    if(scareId!==lastScare){lastScare=scareId;if(scareId>0&&(own?.scareUntil??0)>(room.serverNow??Date.now())&&!gentle)scareAt=time;}
    const scareAge=time-scareAt;scareFace.visible=scareAge>=0&&scareAge<750&&!gentle;
    if(scareFace.visible){const approach=.76+Math.min(1,scareAge/130)*.24;scareFace.scale.set((aspect<.9?.49:.60)*approach,.90*approach,1);scareFace.rotation.z=-.12+Math.sin(time*.025)*.015;scareMaterial.opacity=Math.min(1,scareAge/60)*Math.min(1,(750-scareAge)/230)*.95;}
    renderer.render(scene,camera);
  }
  function destroy(){
    if(disposed)return;disposed=true;geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());renderer.dispose();scene.clear();playerMeshes.clear();monsterMeshes.clear();generators.clear();taskMeshes.clear();
  }
  return{render,resize,destroy};
}
