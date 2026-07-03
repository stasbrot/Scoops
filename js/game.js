"use strict";
/* Scoops - rekonstrukcja HTML5 na podstawie analizy binarki iOS (Scoops 2.6.2, com.eeenmachine.scoops)
   Wszystkie stałe wydobyte z disassembly ARM Thumb-2:
   - 3 zycia (ScoreBar._stars=3), warzywo zabiera zycie (takeStar), gwiazdka dodaje (giveStar)
   - gwiazdka: 1% szansy i TYLKO gdy zycia < 3
   - start: rate=40, speed=5.0, coneTop=(160,460)
   - kamera: 2px/tick gdy topScoop.y < 260, tlo 1px/tick (parallax), 32 FPS
   - stackowanie: krok 33px miedzy srodkami (coneTop.y -= 33 per scoop, nowa gałka na coneTop.y-5.5)
   - punktacja: speedBonus = 3*(inaRow-1) + tier; gałka=speedBonus*50, gwiazdka*100
   - tier: speed>7.0 ->3, >6.0 ->2, reszta ->1  (z (speed-5.0)*100 vs 200/100)
   - tęczowa (typ 7) zmienia sie w smak gałki pod nia
   - sterowanie: accelTarget += (x-accelTarget)/5; targetX = accelTarget*400+160
*/

// ---------- stale z binarki ----------
const W = 320, H = 480;
const FPS = 32, DT_MS = 1000 / FPS;          // 0.03125 s
const THEMES = ["classic","kawaii","skyburger","doodle","monster","cupcake","dizzypad","hats"];
const THEME_NAMES = {classic:"Classic",kawaii:"Kawaii",skyburger:"SkyBurger",doodle:"Doodle",
  monster:"Monster",cupcake:"Cupcake",dizzypad:"Dizzypad",hats:"Hats"};
const WILD = 7;                               // tęczowa
const BAD = [8,9,10];                         // warzywa
const CONE_START_Y = 460;                     // coneTop.y start (ekran 480)
const CONE_TOP_X = 160;
const STACK_STEP = 33;                        // coneTop.y -= 33 na gałkę
const NEW_SCOOP_OFFSET = 5.5;                 // nowa gałka na coneTop.y - 5.5 (przed przesunieciem)
const CAM_TRIGGER_Y = 260;                    // topScoop.y < 260 -> zjazd
const CAM_SLIDE = 2, CAM_SLIDE_BG = 1;        // wieza 2px, tlo 1px na tick
const START_RATE = 40, START_SPEED = 5.0;     // setRate:40 setSpeed:5.0
const SPEED_INC = 0.1;                        // +0.1 przy zlapaniu (increasing speed)
const RATE_RESET = 40, SPEED_RESET = 5.0;     // przy warzywie (resetting emit rate)
const FALL_MULT_HEAVY = 1.2;                  // warzywa/gwiazdka spadaja *1.2
const CULL_Y = 500;                           // prog usuniecia (miss) ~ dol ekranu
const CATCH_DX = 24, CATCH_DY = 25;           // hitTest: |dx|<=24 (0x18), |dy|<25 (0x19)
const CONE_W = 52, CONE_H = 85, SCOOP_W = 64, SCOOP_H = 55;

// scoop_0 = rozek, 1..6 smaki, 7 tęczowa (wild), 8..10 warzywa, star = bonus

// ---------- canvas / skalowanie ----------
const cv = document.getElementById("c");
const ctx = cv.getContext("2d");
const wrap = document.getElementById("wrap");
const initInput = document.getElementById("initInput");
let scale = 1, dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));

function layout(){
  const aw = wrap.clientWidth, ah = wrap.clientHeight;
  scale = Math.min(aw / W, ah / H);
  cv.style.width = Math.round(W * scale) + "px";
  cv.style.height = Math.round(H * scale) + "px";
  cv.width = Math.round(W * scale * dpr);
  cv.height = Math.round(H * scale * dpr);
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  ctx.imageSmoothingEnabled = true;
  positionInitInput();
}
addEventListener("resize", layout);
addEventListener("orientationchange", () => setTimeout(layout, 200));

// ---------- zasoby ----------
const A = window.SCOOPS_ASSETS;
const IMG = {}, SND = {};
function loadImg(key, src){ return new Promise(res => { const i = new Image(); i.onload = () => { IMG[key] = i; res(); }; i.onerror = () => res(); i.src = src; }); }

async function loadAll(){
  const p = [];
  for(const t of THEMES){
    const a = A.themes[t];
    for(let i = 0; i <= 10; i++) if(a["s" + i]) p.push(loadImg(t + "_" + i, a["s" + i]));
    if(a.star) p.push(loadImg(t + "_star", a.star));
    if(a.menu) p.push(loadImg(t + "_menu", a.menu));
    if(a.bg1) p.push(loadImg(t + "_bg1", a.bg1));
    if(a.bg2) p.push(loadImg(t + "_bg2", a.bg2));
    if(a.bg3) p.push(loadImg(t + "_bg3", a.bg3));
  }
  p.push(loadImg("game_star", A.ui.game_star));
  p.push(loadImg("scr_entry", A.screens.entry));
  p.push(loadImg("scr_help", A.screens.help));
  p.push(loadImg("scr_scores", A.screens.scores));
  for(const k in A.audio) SND[k] = A.audio[k];
  await Promise.all(p);
}

// ---------- audio ----------
let audioCtx = null, musicEl = null, muted = false;
const buffers = {};
function initAudio(){
  if(audioCtx) return;
  try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch(e){ audioCtx = null; }
  for(const k of ["bell_1","bell_2","bell_3","button_click","cheer","ding","scoop_hit","veg_hit","whoa"]){
    if(!SND[k]) continue;
    fetch(SND[k]).then(r => r.arrayBuffer()).then(b => audioCtx.decodeAudioData(b)).then(buf => { buffers[k] = buf; }).catch(() => {});
  }
  musicEl = new Audio(SND.music); musicEl.loop = true; musicEl.volume = 0.5;
}
// mapowanie SoundBoard playSfx: index -> plik (z disassembly)
// 1=whoa (blizkie minie warzywa), 2=scoop_hit, 4/5/6=bell (combo rosnie), 7=veg_hit, 8=ding (gwiazdka)
const SFX = {1:"whoa",2:"scoop_hit",4:"bell_1",5:"bell_2",6:"bell_3",7:"veg_hit",8:"ding"};
function playSfx(idx, vol){
  const k = SFX[idx]; if(!k) return; sfx(k, vol);
}
function sfx(k, vol){
  if(muted || !audioCtx || !buffers[k]) return;
  try {
    const s = audioCtx.createBufferSource(); s.buffer = buffers[k];
    const g = audioCtx.createGain(); g.gain.value = (vol == null ? 1 : vol);
    s.connect(g); g.connect(audioCtx.destination); s.start(0);
  } catch(e){}
}
function musicPlay(){ if(muted || !musicEl) return; musicEl.play().catch(() => {}); }
function musicStop(){ if(musicEl){ musicEl.pause(); musicEl.currentTime = 0; } }

// ---------- wyniki (localStorage) ----------
const HS_KEY = "scoops_hiscores_v2";
let memScores = null;
function loadScores(){
  try { const s = localStorage.getItem(HS_KEY); if(s) return JSON.parse(s); } catch(e){}
  return memScores || [];
}
function saveScores(list){
  try { localStorage.setItem(HS_KEY, JSON.stringify(list)); } catch(e){ memScores = list; }
}
function qualifies(score){
  const l = loadScores();
  return score > 0 && (l.length < 10 || score > l[l.length - 1].score);
}
function insertScore(ini, score){
  const l = loadScores();
  const d = new Date();
  l.push({i: ini, score: score, date: (d.getMonth() + 1) + "/" + d.getDate() + "/" + String(d.getFullYear()).slice(2)});
  l.sort((a, b) => b.score - a.score);
  while(l.length > 10) l.pop();
  saveScores(l);
}

// ---------- wejscie ----------
const keys = {};
let pointerActive = false, pointerX = null;
let tiltEnabled = false, tiltRaw = 0;         // surowe gamma w stopniach

addEventListener("keydown", e => {
  keys[e.key] = true;
  if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"," "].includes(e.key)) e.preventDefault();
  if((state === "playing" || state === "paused") && (e.key === "Escape" || e.key === "p" || e.key === "P")) togglePause();
});
addEventListener("keyup", e => { keys[e.key] = false; });

function stageCoords(cx, cy){
  const r = cv.getBoundingClientRect();
  return { x: (cx - r.left) / scale, y: (cy - r.top) / scale };
}
cv.addEventListener("pointerdown", e => {
  const p = stageCoords(e.clientX, e.clientY);
  handleTap(p.x, p.y);
  if(state === "playing"){ pointerActive = true; pointerX = p.x; }
});
cv.addEventListener("pointermove", e => { if(pointerActive){ pointerX = stageCoords(e.clientX, e.clientY).x; } });
addEventListener("pointerup", () => { pointerActive = false; });
addEventListener("pointercancel", () => { pointerActive = false; });

function enableTilt(){
  if(tiltEnabled) return;
  function handler(ev){ if(ev.gamma == null) return; tiltRaw = ev.gamma; tiltEnabled = true; }
  if(typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function"){
    DeviceOrientationEvent.requestPermission().then(r => { if(r === "granted") addEventListener("deviceorientation", handler); }).catch(() => {});
  } else if(typeof DeviceOrientationEvent !== "undefined"){
    addEventListener("deviceorientation", handler);
  }
}

// ---------- stan gry ----------
let state = "menu";        // menu, help, scores, entry, playing, paused, gameover
let themeIdx = 0;
let pendingScore = 0;

const g = {};
function resetGame(){
  g.scoops = [];            // wieza: [{type, x}] od dolu; x = pozycja pozioma srodka gałki
  g.coneTopX = CONE_TOP_X;  // aktualny x wierzcholka (kolysze sie)
  g.coneTopY = CONE_START_Y;// aktualny y wierzcholka (zjezdza)
  g.targetX = CONE_TOP_X;   // cel z akcelerometru/klawiatury
  g.accelTarget = 0;        // wygladzana wartosc x akcelerometru
  g.items = [];             // spadajace: {x,y,type,rot,spin,star}
  g.score = 0;
  g.stars = 3;              // ZYCIA
  g.starsCaught = 0;
  g.sequential = 0;         // seria bez pudla
  g.missSeq = 0;
  g.speed = START_SPEED;
  g.rate = START_RATE;
  g.tick = 0;
  g.bgOffset = 0;           // przesuniecie tla (parallax)
  g.floats = [];            // "+N", "1UP", "NX"
  g.shake = 0;
  g.over = false;
  g.newHi = false;
  g.emitEnabled = true;
  // pierwsza gałka startowa (startGame wola addScoop raz? nie - zaczyna z pustym rozkiem)
}

function currentTheme(){ return THEMES[themeIdx]; }

// inaRow: dlugosc serii tego samego smaku liczac od gory (jak w binarce)
function inaRow(){
  const n = g.scoops.length;
  if(n === 0) return 0;
  const top = g.scoops[n - 1].type;
  let c = 0;
  for(let i = n - 1; i >= 0; i--){ if(g.scoops[i].type === top) c++; else break; }
  return c;
}
function topType(){ const n = g.scoops.length; return n ? g.scoops[n - 1].type : 0; }

// speedBonus = 3*(inaRow-1) + tier   (tier z (speed-5)*100 vs 200/100)
function updateBonus(){
  const ir = inaRow();
  const speedInt = Math.round((g.speed - 5.0) * 100);
  let tier = 1;
  if(speedInt > 200) tier = 3; else if(speedInt > 100) tier = 2;
  g.speedBonus = 3 * (ir - 1) + tier + g.sequential;
  if(g.speedBonus < 1) g.speedBonus = 1;
}

// losowanie typu (Scoop initWithType:allowExtraLife) - gwiazdka 1% i tylko gdy zycia<3
function rollType(){
  const allowExtraLife = (g.stars < 3);
  if(allowExtraLife && Math.random() < 0.01) return -1;       // gwiazdka
  return 1 + Math.floor(Math.random() * 10);                  // 1..10 rownomiernie
}

function spawnItem(){
  const t = rollType();
  const x = 20 + Math.random() * 280;                          // rand*280+20
  const rot = Math.random() * 0.2 - 0.1;                       // rand*0.2-0.1 rad
  g.items.push({x: x, y: -20, type: t, rot: rot, spin: 0, star: (t === -1)});
}

// ---------- przejscia ----------
function startGame(){
  resetGame();
  updateBonus();
  state = "playing";
  musicPlay();
  sfx("button_click");
}
function togglePause(){
  if(state === "playing"){ state = "paused"; if(musicEl) musicEl.pause(); }
  else if(state === "paused"){ state = "playing"; musicPlay(); }
}
let gameOverT = 0;
function gameOver(){
  state = "gameover";
  g.over = true;
  musicStop();
  g.newHi = qualifies(g.score);
  pendingScore = g.score;
  if(g.newHi) sfx("cheer"); else sfx("whoa");
  gameOverT = 0;
}

// ---------- aktualizacja (1 tick = 1/32 s, jak timer w grze) ----------
let acc = 0;
function step(){
  g.tick++;

  // --- wejscie -> targetX (accelerometer:didAccelerate) ---
  if(tiltEnabled){
    const x = Math.max(-1, Math.min(1, tiltRaw / 45)); // gamma ~ przyspieszenie x
    g.accelTarget += (x - g.accelTarget) / 5.0;
    g.targetX = Math.floor(g.accelTarget * 400) + 160;
  }
  let dir = 0;
  if(keys["ArrowLeft"] || keys["a"] || keys["A"]) dir -= 1;
  if(keys["ArrowRight"] || keys["d"] || keys["D"]) dir += 1;
  if(dir !== 0) g.targetX += dir * 9;               // ~288 px/s
  if(pointerActive && pointerX != null) g.targetX += (pointerX - g.targetX) * 0.5;
  g.targetX = Math.max(30, Math.min(W - 30, g.targetX));

  // --- kolysanie wiezy (Cone.animate: sprezyna od dolu do gory) ---
  // wierzcholek dazy do targetX; im wyzej tym bardziej sie kolysze
  const n = g.scoops.length;
  const hf = Math.min(1, n / 24);
  const k = 0.28 - hf * 0.18;      // sztywnosc spada z wysokoscia
  if(g.coneVX == null) g.coneVX = 0;
  g.coneVX += (g.targetX - g.coneTopX) * k;
  g.coneVX *= (0.80 - hf * 0.06);  // tlumienie
  g.coneTopX += g.coneVX;

  // --- kamera: gdy topScoop.y < 260 -> zjazd 2px, tlo 1px (parallax) ---
  const hasTop = n > 0;
  if(hasTop && g.coneTopY < CAM_TRIGGER_Y){
    const slide = CAM_SLIDE;
    g.coneTopY += slide;
    g.bgOffset += slide * (CAM_SLIDE_BG / CAM_SLIDE); // tlo o polowe wolniej
  }

  // --- emisja: co `rate` tickow (gated rate<1000) ---
  if(g.emitEnabled && g.rate < 1000 && (g.tick % Math.max(1, g.rate | 0)) === 0){
    spawnItem();
  }

  // --- spadanie i lapanie ---
  const catchX = hasTop ? g.coneTopX : g.coneTopX;   // wierzcholek
  const catchY = g.coneTopY;                          // y wierzcholka
  for(let i = g.items.length - 1; i >= 0; i--){
    const it = g.items[i];
    // predkosc spadania: typ>=8 (warzywa) i gwiazdka *1.2, reszta *1
    const heavy = (it.type >= 8 || it.star);
    const v = g.speed * (heavy ? FALL_MULT_HEAVY : 1.0) * 3.0; // *3 skala px/tick -> plynnosc
    it.y += v;
    it.spin += 0.05 * g.speed * 0.2;

    // graniczny prog: gałka minela wierzcholek (miss) -> usun
    if(it.y > catchY + CATCH_DY + 40){
      // "close call" dzwiek jesli warzywo minelo blisko w poziomie (glanceTestScoop)
      g.items.splice(i, 1);
      continue;
    }
    // hitTest: scoop.y >= coneTop.y-? ; |dx|<=24 ; |dy|<25
    const dx = Math.abs(it.x - catchX);
    const dy = Math.abs(it.y - catchY);
    if(dy < CATCH_DY && dx <= CATCH_DX){
      collect(it, i);
    }
  }

  // --- floaty ---
  for(let i = g.floats.length - 1; i >= 0; i--){
    const f = g.floats[i]; f.y -= 1.1; f.life--;
    if(f.life <= 0) g.floats.splice(i, 1);
  }
  if(g.shake > 0) g.shake--;
}

function collect(it, idx){
  g.items.splice(idx, 1);

  if(it.star){
    // gwiazdka: giveStar -> jesli oddano zycie: "1UP", inaczej punkty speedBonus*100
    g.starsCaught++;
    playSfx(8, 0.9);
    if(g.stars < 3){
      g.stars++;
      addFloat("1UP", g.coneTopX, g.coneTopY, "#7CFC00", 30);
    } else {
      g.missSeq = 0;
      updateBonus();
      const pts = g.speedBonus * 100;
      g.score += pts;
      addFloat("+" + pts, it.x, it.y, "#ffe14d", 26);
    }
    return;
  }

  const type = it.type;

  if(BAD.includes(type)){
    // warzywo: reset serii, rate=40, speed=5.0, takeStar; jesli 0 zyc -> game over
    g.sequential = 0;
    g.rate = RATE_RESET;
    g.speed = SPEED_RESET;
    updateBonus();
    playSfx(7);                     // veg_hit
    g.stars--;
    g.shake = 8;
    if(g.stars <= 0){
      g.stars = 0;
      gameOver();
    }
    return;
  }

  // dobra gałka (1..7). increasing speed: rate-=1, speed+=0.1
  if(g.rate > 1) g.rate -= 1;
  g.speed += SPEED_INC;

  let placeType = type;
  // tęczowa (7) zmienia sie w smak gałki pod nia (jesli jest i typ<=7)
  if(type === WILD){
    const tt = topType();
    if(tt !== 0 && tt <= 7) placeType = tt;
  }

  // dodaj do wiezy
  addScoopToTower(placeType, it.x);

  // dzwiek zalezny od inaRow (1->2, 2->4, 3->5, >3->6)
  const ir = inaRow();
  let s = 2; if(ir === 2) s = 4; else if(ir === 3) s = 5; else if(ir > 3) s = 6;
  playSfx(s, 0.9);

  g.missSeq = 0;
  updateBonus();
  const pts = g.speedBonus * 50;
  g.score += pts;
  // rozmiar czcionki floata = pts/10 + 10 (jak emit:atPoint:size:)
  addFloat("+" + pts, it.x, it.y, "#ffffff", Math.min(40, pts / 10 + 10));
  if(ir >= 2) addFloat(ir + "X", g.coneTopX, g.coneTopY - 16, "#fff", 18);
  g.sequential++;
}

function addScoopToTower(type, itemX){
  // addScoop: nowa gałka laduje na coneTop.y-5.5, potem coneTop.y -= 33
  const nx = g.coneTopX;               // sztywno na wierzcholku (wieza rosnie pionowo)
  g.scoops.push({type: type, x: nx});
  g.coneTopY -= STACK_STEP;
  // maly impuls kolysania od bocznego uderzenia
  if(g.coneVX == null) g.coneVX = 0;
  g.coneVX += (itemX - g.coneTopX) * 0.03;
}

function addFloat(txt, x, y, color, size){ g.floats.push({txt: txt, x: x, y: y, life: 28, color: color, size: size || 18}); }

// ---------- rysowanie ----------
function drawScoop(type, cx, cy, rot, scaleF){
  const t = currentTheme();
  let img;
  if(type === -1) img = IMG[t + "_star"] || IMG.classic_star;
  else img = IMG[t + "_" + type];
  if(!img) return;
  const s = scaleF || 1;
  if(rot){
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot); ctx.scale(s, s);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
    ctx.restore();
  } else {
    ctx.drawImage(img, cx - img.width * s / 2, cy - img.height * s / 2, img.width * s, img.height * s);
  }
}

function drawBackground(){
  const t = currentTheme();
  const off = g.bgOffset;
  if(t === "classic"){
    const bg1 = IMG.classic_bg1, bg2 = IMG.classic_bg2, bg3 = IMG.classic_bg3;
    if(bg1){ ctx.drawImage(bg1, 0, H - bg1.height + off, W, bg1.height); }
    if(bg2){ ctx.drawImage(bg2, 0, H - bg1.height - bg2.height + off, W, bg2.height); }
    if(bg3){ ctx.drawImage(bg3, 0, H - bg1.height - bg2.height - bg3.height + off, W, bg3.height); }
    const top = H - bg1.height - bg2.height - (bg3 ? bg3.height : 0) + off;
    if(top > 0){ ctx.fillStyle = "#0a0f2a"; ctx.fillRect(0, 0, W, top); }
  } else {
    const bg1 = IMG[t + "_bg1"], bg2 = IMG[t + "_bg2"];
    if(bg1){ ctx.drawImage(bg1, 0, H - bg1.height + off, W, bg1.height); }
    if(bg2){ ctx.drawImage(bg2, 0, H - bg1.height - bg2.height + off, W, bg2.height); }
    const top = H - bg1.height - (bg2 ? bg2.height : 0) + off;
    if(top > 0){ ctx.fillStyle = "#0a1530"; ctx.fillRect(0, 0, W, top); }
  }
}

function drawTower(){
  const t = currentTheme();
  const n = g.scoops.length;
  // rozek: srodek pod najnizsza gałka
  const coneImg = IMG[t + "_0"];
  // wierzcholek (gora najwyzszej gałki) jest na (coneTopX, coneTopY)
  // gałki schodza w dol co 33px; rozek pod ostatnia
  // lekkie wygiecie: interpolacja x miedzy targetX(dol) a coneTopX(gora)
  for(let i = 0; i < n; i++){
    const frac = n <= 1 ? 1 : i / (n - 1);            // 0 dol, 1 gora
    const sx = g.targetX + (g.coneTopX - g.targetX) * frac;
    const sy = g.coneTopY + (n - 1 - i) * STACK_STEP;
    drawScoop(g.scoops[i].type, sx, sy + 2);
  }
  if(coneImg){
    const cy = g.coneTopY + n * STACK_STEP + coneImg.height / 2 - 8;
    ctx.drawImage(coneImg, g.targetX - coneImg.width / 2, cy - coneImg.height / 2, coneImg.width, coneImg.height);
  }
}

function drawItems(){
  for(const it of g.items){
    if(it.star){
      const s = 1 + 0.1 * Math.sin(performance.now() / 120);
      drawScoop(-1, it.x, it.y, 0, s);
    } else {
      drawScoop(it.type, it.x, it.y, it.rot);
    }
  }
}

function roundRect(x, y, w, h, r){ ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

function drawHUD(){
  ctx.save();
  // wynik (American Typewriter jak w grze)
  ctx.font = "bold 22px 'American Typewriter','Courier New',monospace";
  ctx.textAlign = "left"; ctx.textBaseline = "top";
  ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,0.45)";
  ctx.strokeText(String(g.score), 10, 8);
  ctx.fillStyle = "#fff"; ctx.fillText(String(g.score), 10, 8);

  // ZYCIA: 3 ikony gwiazdek (game_star), zapalone = zycia
  const gs = IMG.game_star;
  if(gs){
    for(let i = 0; i < 3; i++){
      const x = W - 10 - (i + 1) * 24, y = 10;
      ctx.globalAlpha = i < g.stars ? 1 : 0.25;
      ctx.drawImage(gs, x, y, 20, 20);
    }
    ctx.globalAlpha = 1;
  }

  // pasek premii/predkosci
  ctx.font = "bold 13px 'American Typewriter',monospace";
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(0,0,0,0.4)"; roundRect(W / 2 - 34, 8, 68, 20, 8); ctx.fill();
  ctx.fillStyle = "#ffe14d";
  ctx.fillText("x" + (g.speedBonus || 1), W / 2, 11);

  // floaty
  ctx.textBaseline = "middle";
  for(const f of g.floats){
    ctx.globalAlpha = Math.max(0, Math.min(1, f.life / 28));
    ctx.font = "bold " + (f.size | 0) + "px 'American Typewriter',Arial";
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,0.5)";
    ctx.strokeText(f.txt, f.x, f.y);
    ctx.fillStyle = f.color; ctx.fillText(f.txt, f.x, f.y);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

function drawScreenImg(img){ if(img) ctx.drawImage(img, 0, 0, W, H); }

// ---------- menu ----------
const menuBtns = [
  {label: "Play", sub: ">", color: "#8fe06a", y: 210, act: () => { initAudio(); enableTilt(); startGame(); }},
  {label: "Scores", sub: "123", color: "#7ec6f0", y: 270, act: () => { sfx("button_click"); state = "scores"; }},
  {label: "Help", sub: "?", color: "#f0a6d8", y: 330, act: () => { sfx("button_click"); state = "help"; }},
];
let themeBtnRects = [];
function drawMenu(){
  const t = currentTheme();
  drawScreenImg(IMG[t + "_menu"] || IMG.classic_menu);
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  for(const b of menuBtns){
    ctx.font = "bold 30px 'American Typewriter','Helvetica Neue',Arial";
    ctx.lineWidth = 5; ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.strokeText(b.label + "  " + b.sub, W / 2, b.y);
    ctx.fillStyle = b.color; ctx.fillText(b.label + "  " + b.sub, W / 2, b.y);
  }
  // przelacznik motywow
  themeBtnRects = [];
  const y = 398;
  ctx.fillStyle = "rgba(0,0,0,0.45)"; roundRect(W / 2 - 95, y - 16, 190, 32, 16); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.font = "bold 22px Arial";
  ctx.fillText("‹", W / 2 - 78, y - 1); themeBtnRects.push({x: W / 2 - 95, y: y - 16, w: 40, h: 32, d: -1});
  ctx.fillText("›", W / 2 + 78, y - 1); themeBtnRects.push({x: W / 2 + 55, y: y - 16, w: 40, h: 32, d: 1});
  ctx.font = "bold 15px 'American Typewriter',Arial";
  ctx.fillText(THEME_NAMES[t], W / 2, y);
  ctx.font = "12px 'American Typewriter',Arial"; ctx.fillStyle = "rgba(60,60,70,0.85)";
  ctx.fillText("← → / mysz / przechył  •  tap = pauza", W / 2, 452);
}

// ---------- scores ----------
let scoresBackRect = {};
function drawScores(){
  drawScreenImg(IMG.scr_scores);
  const list = loadScores();
  ctx.textBaseline = "middle";
  const x0 = 44, x1 = 250, top = 178, rowH = (400 - 178) / 10;
  ctx.font = "bold 15px 'American Typewriter','Courier New',monospace";
  for(let i = 0; i < 10; i++){
    const e = list[i], y = top + rowH * i + rowH / 2;
    ctx.textAlign = "left"; ctx.fillStyle = "rgba(90,70,20,0.9)";
    ctx.fillText((i + 1) + ".", x0, y);
    if(e){
      ctx.fillStyle = "#5a4a10"; ctx.fillText(e.i, x0 + 30, y);
      ctx.textAlign = "right"; ctx.fillText(String(e.score), x1, y);
    }
  }
  ctx.textAlign = "center"; ctx.font = "bold 16px 'American Typewriter',Arial"; ctx.fillStyle = "#7a6a30";
  ctx.fillText("‹ Menu", 46, 26);
  scoresBackRect = {x: 6, y: 8, w: 90, h: 36};
}

// ---------- help ----------
let helpBackRect = {};
function drawHelp(){
  drawScreenImg(IMG.scr_help);
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.font = "bold 16px 'American Typewriter',Arial"; ctx.fillStyle = "#e9e2ff";
  ctx.fillText("‹ Menu", 46, 26);
  helpBackRect = {x: 6, y: 8, w: 90, h: 36};
  ctx.font = "11px 'American Typewriter',Arial"; ctx.fillStyle = "rgba(70,55,110,0.9)";
  ctx.fillText("Na komputerze: strzałki ← → lub mysz.", W / 2, 452);
}

// ---------- game over ----------
let gameoverBtns = [];
function drawGameOver(){
  drawGameScene();
  ctx.fillStyle = "rgba(0,0,0," + Math.min(0.55, gameOverT / 20) + ")"; ctx.fillRect(0, 0, W, H);
  const a = Math.min(1, gameOverT / 12);
  ctx.globalAlpha = a;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.lineWidth = 6; ctx.strokeStyle = "#000";
  ctx.font = g.newHi ? "bold 30px 'American Typewriter',Arial" : "bold 40px 'American Typewriter',Arial";
  const title = g.newHi ? "New High Score!" : "Game Over";
  ctx.strokeText(title, W / 2, 150);
  ctx.fillStyle = g.newHi ? "#ffe14d" : "#fff"; ctx.fillText(title, W / 2, 150);
  ctx.font = "bold 46px 'American Typewriter',Arial"; ctx.fillStyle = "#fff";
  ctx.lineWidth = 6; ctx.strokeText(String(g.score), W / 2, 215); ctx.fillText(String(g.score), W / 2, 215);

  gameoverBtns = [];
  const bs = [
    {t: "Play Again", y: 300, act: () => startGame()},
    {t: g.newHi ? "Enter Initials" : "Menu", y: 360, act: () => { if(g.newHi){ state = "entry"; entryInit(); } else { sfx("button_click"); state = "menu"; } }},
  ];
  ctx.font = "bold 24px 'American Typewriter',Arial";
  for(const b of bs){
    ctx.fillStyle = "rgba(255,255,255,0.15)"; roundRect(W / 2 - 100, b.y - 24, 200, 44, 12); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.strokeStyle = "rgba(0,0,0,0.4)"; ctx.lineWidth = 3;
    ctx.strokeText(b.t, W / 2, b.y - 2); ctx.fillText(b.t, W / 2, b.y - 2);
    gameoverBtns.push({x: W / 2 - 100, y: b.y - 24, w: 200, h: 44, act: b.act});
  }
  ctx.globalAlpha = 1;
}

// ---------- inicjaly ----------
let entryInitials = "", entryBtns = [];
function positionInitInput(){
  if(state !== "entry"){ initInput.style.display = "none"; return; }
  const r = cv.getBoundingClientRect();
  const bx = 78, by = 175, bw = 172, bh = 70;
  initInput.style.display = "block";
  initInput.style.left = (r.left + bx * scale) + "px";
  initInput.style.top = (r.top + by * scale) + "px";
  initInput.style.width = (bw * scale) + "px";
  initInput.style.height = (bh * scale) + "px";
  initInput.style.fontSize = (30 * scale) + "px";
}
function entryInit(){ entryInitials = ""; initInput.value = ""; positionInitInput(); setTimeout(() => { try { initInput.focus(); } catch(e){} }, 50); }
initInput.addEventListener("input", () => {
  entryInitials = initInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3);
  initInput.value = entryInitials;
});
function drawEntry(){
  drawScreenImg(IMG.scr_entry);
  positionInitInput();
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.font = "bold 40px 'American Typewriter','Helvetica Neue',Arial";
  const disp = (entryInitials + "___").slice(0, 3), cxs = [128, 160, 192];
  for(let i = 0; i < 3; i++){
    ctx.fillStyle = i < entryInitials.length ? "#5a7a3a" : "rgba(90,122,58,0.4)";
    ctx.fillText(disp[i], cxs[i], 205);
  }
  ctx.font = "bold 15px 'American Typewriter',Arial"; ctx.fillStyle = "rgba(90,122,58,0.85)";
  ctx.fillText("Wpisz inicjały (A-Z), potem ›", W / 2, 300);
  entryBtns = [
    {x: 40, y: 385, w: 95, h: 45, act: () => { entryInitials = ""; initInput.value = ""; sfx("button_click"); try { initInput.focus(); } catch(e){} }},
    {x: 185, y: 385, w: 95, h: 45, act: () => submitInitials()},
  ];
}
function submitInitials(){
  const ini = (entryInitials || "AAA").padEnd(3, "A").slice(0, 3);
  insertScore(ini, pendingScore);
  sfx("button_click");
  initInput.style.display = "none";
  state = "scores";
}

// ---------- pauza ----------
function drawPaused(){
  drawGameScene();
  ctx.fillStyle = "rgba(0,0,0,0.5)"; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.font = "bold 40px 'American Typewriter',Arial"; ctx.lineWidth = 6; ctx.strokeStyle = "#000";
  ctx.strokeText("Paused", W / 2, 200); ctx.fillStyle = "#fff"; ctx.fillText("Paused", W / 2, 200);
  ctx.font = "bold 20px 'American Typewriter',Arial"; ctx.fillText("Dotknij, aby wznowić", W / 2, 250);
}

// ---------- tap ----------
function inRect(px, py, r){ return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h; }
function handleTap(px, py){
  if(state === "menu"){
    for(const b of menuBtns){ if(py >= b.y - 22 && py <= b.y + 22){ b.act(); return; } }
    for(const r of themeBtnRects){ if(inRect(px, py, r)){ switchTheme(r.d); return; } }
  } else if(state === "scores"){ if(inRect(px, py, scoresBackRect)){ sfx("button_click"); state = "menu"; } }
  else if(state === "help"){ if(inRect(px, py, helpBackRect)){ sfx("button_click"); state = "menu"; } }
  else if(state === "playing"){ togglePause(); }
  else if(state === "paused"){ togglePause(); }
  else if(state === "gameover"){ for(const b of gameoverBtns){ if(inRect(px, py, b)){ b.act(); return; } } }
  else if(state === "entry"){ for(const b of entryBtns){ if(inRect(px, py, b)){ b.act(); return; } } }
}
function switchTheme(d){ themeIdx = (themeIdx + d + THEMES.length) % THEMES.length; sfx("button_click"); }

// ---------- scena gry ----------
function drawGameScene(){ drawBackground(); drawTower(); drawItems(); drawHUD(); }

// ---------- petla (staly krok 32 Hz) ----------
let last = performance.now();
function frame(now){
  let dt = now - last; last = now;
  if(dt > 250) dt = 250;
  if(state === "playing"){
    acc += dt;
    while(acc >= DT_MS){ step(); acc -= DT_MS; }
  } else { acc = 0; }
  if(state === "gameover") gameOverT += dt / DT_MS;

  ctx.save();
  if((state === "playing" || state === "gameover") && g.shake > 0){
    const s = g.shake * 0.6; ctx.translate((Math.random() - 0.5) * s, (Math.random() - 0.5) * s);
  }
  ctx.clearRect(-10, -10, W + 20, H + 20);
  if(state === "menu") drawMenu();
  else if(state === "scores") drawScores();
  else if(state === "help") drawHelp();
  else if(state === "entry") drawEntry();
  else if(state === "playing") drawGameScene();
  else if(state === "paused") drawPaused();
  else if(state === "gameover") drawGameOver();
  ctx.restore();

  if(state !== "entry") initInput.style.display = "none";
  requestAnimationFrame(frame);
}

// ---------- boot ----------
(async function(){
  layout();
  ctx.fillStyle = "#111"; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.font = "20px Arial";
  ctx.fillText("Ładowanie...", W / 2, H / 2);
  await loadAll();
  resetGame(); updateBonus();
  state = "menu";
  last = performance.now();
  requestAnimationFrame(frame);
})();
