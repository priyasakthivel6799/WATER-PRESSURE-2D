(() => {
  "use strict";

  const canvas = document.querySelector("#game");
  const ctx = canvas.getContext("2d");
  const status = document.querySelector("#status");
  const restartButton = document.querySelector("#restart");
  const WIDTH = 960;
  const HEIGHT = 540;
  ctx.scale(canvas.width / WIDTH, canvas.height / HEIGHT);
  const keys = new Set();
  const particles = [];
  const solids = [
    { x: 0, y: 450, w: 292, h: 90, kind: "shore" },
    { x: 682, y: 332, w: 278, h: 208, kind: "shore" }
  ];
  const obstacles = [
    { x: 748, y: 294, w: 46, h: 38, kind: "crate" },
    { x: 814, y: 306, w: 34, h: 26, kind: "crate" },
    { x: 850, y: 285, w: 26, h: 47, kind: "crate" }
  ];
  const hazards = [
    { x: 205, baseY: 450, w: 30, height: 70, phase: 0 },
    { x: 710, baseY: 332, w: 30, height: 66, phase: 1.55 }
  ];
  const platform = {
    x: 416, w: 164, h: 22, low: 410, high: 260,
    y: 410, previousY: 410, targetY: 410
  };
  const player = {
    x: 72, y: 407, w: 30, h: 43, vx: 0, vy: 0,
    grounded: false, riding: false, facing: 1, walkPhase: 0
  };
  const goal = { x: 880, y: 286, w: 64, h: 46 };
  const PRESSURE_MIN = 0;
  const PRESSURE_MAX = 100;
  const PRESSURE_BUILD_RATE = 48;
  const PRESSURE_RELEASE_RATE = 58;
  const PLATFORM_READY_PRESSURE = 78;
  const GAME_STATUS = {
    PLAYING: "playing",
    PAUSED: "paused",
    GAME_OVER: "game-over",
    COMPLETED: "level-completed"
  };
  const GAME_STATUS_LABELS = {
    [GAME_STATUS.PLAYING]: "PLAYING",
    [GAME_STATUS.PAUSED]: "PAUSED",
    [GAME_STATUS.GAME_OVER]: "GAME OVER",
    [GAME_STATUS.COMPLETED]: "LEVEL COMPLETED"
  };
  const HAZARD_CYCLE = 3.4;
  const HAZARD_ACTIVE_TIME = 1.35;
  const JUMP_BUFFER_TIME = 0.14;
  const COYOTE_TIME = 0.11;
  const JUMP_SPEED = -500;
  const HELD_JUMP_GRAVITY = 1000;
  const RELEASED_JUMP_GRAVITY = 1800;
  const FALL_GRAVITY = 1850;
  const MAX_FALL_SPEED = 900;
  let pressure = PRESSURE_MIN;
  let lives = 3;
  let playerState = "GROUND";
  let gameStatus = GAME_STATUS.PLAYING;
  let gameOverReason = "";
  let jumpBufferTimer = 0;
  let coyoteTimer = 0;
  let lastTime = 0;
  let time = 0;
  let audioContext = null;
  let liftSound = null;

  function getAudioContext() {
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextConstructor) return null;
    if (!audioContext) audioContext = new AudioContextConstructor();
    if (audioContext.state === "suspended") audioContext.resume();
    return audioContext;
  }

  function playTone(startFrequency, endFrequency, duration, delay = 0, waveform = "sine", volume = .03) {
    const audio = getAudioContext();
    if (!audio) return;

    const start = audio.currentTime + delay;
    const end = start + duration;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = waveform;
    oscillator.frequency.setValueAtTime(startFrequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(endFrequency, end);
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.linearRampToValueAtTime(volume, start + Math.min(.02, duration * .25));
    gain.gain.exponentialRampToValueAtTime(.0001, end);
    oscillator.connect(gain);
    gain.connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(end + .02);
  }

  function playJumpSound() {
    playTone(260, 570, .16, 0, "triangle", .035);
  }

  function playPressureSound(building) {
    if (building) playTone(170, 300, .18, 0, "sine", .025);
    else playTone(290, 145, .2, 0, "triangle", .025);
  }

  function setLiftSound(playing) {
    if (playing && !liftSound) {
      const audio = getAudioContext();
      if (!audio) return;
      const oscillator = audio.createOscillator();
      const filter = audio.createBiquadFilter();
      const gain = audio.createGain();
      const now = audio.currentTime;
      oscillator.type = "triangle";
      oscillator.frequency.setValueAtTime(78, now);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(220, now);
      gain.gain.setValueAtTime(.0001, now);
      gain.gain.exponentialRampToValueAtTime(.012, now + .08);
      oscillator.connect(filter);
      filter.connect(gain);
      gain.connect(audio.destination);
      oscillator.start(now);
      liftSound = { oscillator, gain };
    } else if (!playing && liftSound) {
      const audio = audioContext;
      const sound = liftSound;
      liftSound = null;
      const now = audio.currentTime;
      sound.gain.gain.cancelScheduledValues(now);
      sound.gain.gain.setTargetAtTime(.0001, now, .035);
      sound.oscillator.stop(now + .18);
    }
  }

  function playWinSound() {
    playTone(440, 660, .2, 0, "sine", .04);
    playTone(554, 830, .22, .13, "sine", .04);
    playTone(659, 990, .36, .27, "sine", .045);
  }

  function pressureRatio() {
    return pressure / PRESSURE_MAX;
  }

  function pressurePercent() {
    return Math.round(pressure);
  }

  function resetPlayer() {
    setLiftSound(false);
    keys.clear();
    player.x = 72;
    player.y = 407;
    player.vx = 0;
    player.vy = 0;
    player.grounded = false;
    player.riding = false;
    player.facing = 1;
    player.walkPhase = 0;
    playerState = "GROUND";
    jumpBufferTimer = 0;
    coyoteTimer = 0;
    particles.length = 0;
    platform.y = platform.low;
    platform.previousY = platform.y;
    platform.targetY = platform.y;
    pressure = PRESSURE_MIN;
  }

  function reset() {
    resetPlayer();
    lives = 3;
    gameStatus = GAME_STATUS.PLAYING;
    gameOverReason = "";
    time = 0;
    status.textContent = "Reach the goal flag on the far ledge.";
  }

  function endGame(reason) {
    setLiftSound(false);
    gameStatus = GAME_STATUS.GAME_OVER;
    gameOverReason = reason;
    playerState = "LOST";
    keys.clear();
    jumpBufferTimer = 0;
    status.textContent = `${reason} Press R or ↻ to try again.`;
  }

  function loseLife(reason) {
    lives = Math.max(0, lives - 1);
    if (lives === 0) {
      endGame("Out of lives.");
      return;
    }

    resetPlayer();
    status.textContent = `${reason} ${lives} lives left—try again.`;
  }

  function rectanglesOverlap(a, b) {
    return a.x < b.x + b.w &&
      a.x + a.w > b.x &&
      a.y < b.y + b.h &&
      a.y + a.h > b.y;
  }

  function spawnDust(x, y, count) {
    for (let i = 0; i < count; i++) {
      const spread = i - (count - 1) / 2;
      const life = .24 + (i % 3) * .04;
      particles.push({
        x,
        y,
        vx: spread * 34,
        vy: -35 - (i % 2) * 18,
        size: 2 + (i % 3) * .6,
        life,
        maxLife: life
      });
    }
  }

  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const particle = particles[i];
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 120 * dt;
      if (particle.life <= 0) particles.splice(i, 1);
    }
  }

  function drawParticles() {
    for (const particle of particles) {
      ctx.globalAlpha = Math.max(0, particle.life / particle.maxLife) * .7;
      ctx.fillStyle = "#d5eee0";
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function keyDown(key) {
    if (key === "KeyR") {
      reset();
      return;
    }
    if (key === "KeyP") {
      if (gameStatus === GAME_STATUS.PLAYING) {
        setLiftSound(false);
        gameStatus = GAME_STATUS.PAUSED;
        keys.clear();
        jumpBufferTimer = 0;
        status.textContent = "Game paused. Press P or ↻ to resume.";
      } else if (gameStatus === GAME_STATUS.PAUSED) {
        gameStatus = GAME_STATUS.PLAYING;
        status.textContent = "Game resumed.";
      }
      return;
    }
    if (gameStatus !== GAME_STATUS.PLAYING) return;

    const alreadyPressed = keys.has(key);
    keys.add(key);
    if (!alreadyPressed) {
      getAudioContext();
      if (key === "KeyE" || key === "ArrowUp") playPressureSound(true);
      if (key === "KeyQ" || key === "ArrowDown") playPressureSound(false);
    }
    if ((key === "Space" || key === "KeyW") && !alreadyPressed) {
      jumpBufferTimer = JUMP_BUFFER_TIME;
    }
  }

  function keyUp(key) {
    keys.delete(key);
  }

  function keyboardCode(event) {
    if (event.code && event.code !== "Unidentified") return event.code;
    if (event.key === " ") return "Space";
    if (/^[a-z]$/i.test(event.key)) return `Key${event.key.toUpperCase()}`;
    return event.key;
  }

  window.addEventListener("keydown", (event) => {
    const key = keyboardCode(event);
    if (event.target === restartButton && (key === "Enter" || key === "Space")) return;
    if (event.repeat && (key === "KeyP" || key === "KeyR")) return;
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space", "KeyW"].includes(key)) event.preventDefault();
    keyDown(key);
  });
  window.addEventListener("keyup", (event) => keyUp(keyboardCode(event)));
  window.addEventListener("blur", () => {
    keys.clear();
    jumpBufferTimer = 0;
    setLiftSound(false);
  });

  document.querySelectorAll(".controls button[data-key]").forEach((button) => {
    const key = button.dataset.key;
    const release = () => {
      keyUp(key);
      button.classList.remove("pressed");
    };
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      button.classList.add("pressed");
      keyDown(key);
    });
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
  });
  restartButton.addEventListener("click", reset);

  function update(dt) {
    if (gameStatus !== GAME_STATUS.PLAYING) return;
    time += dt;
    const wasGrounded = player.grounded;

    if (keys.has("ArrowUp") || keys.has("KeyE")) {
      pressure = Math.min(PRESSURE_MAX, pressure + dt * PRESSURE_BUILD_RATE);
    }
    if (keys.has("ArrowDown") || keys.has("KeyQ")) {
      pressure = Math.max(PRESSURE_MIN, pressure - dt * PRESSURE_RELEASE_RATE);
    }

    platform.previousY = platform.y;
    platform.targetY = platform.low - (platform.low - platform.high) * pressureRatio();
    const liftEase = 1 - Math.exp(-10 * dt);
    platform.y += (platform.targetY - platform.y) * liftEase;
    if (Math.abs(platform.targetY - platform.y) < .05) platform.y = platform.targetY;
    setLiftSound(Math.abs(platform.y - platform.previousY) > .08);
    if (player.riding) player.y += platform.y - platform.previousY;

    const left = keys.has("ArrowLeft") || keys.has("KeyA");
    const right = keys.has("ArrowRight") || keys.has("KeyD");
    const direction = Number(right) - Number(left);
    if (direction) player.facing = direction;
    const acceleration = player.grounded ? 1900 : 1250;
    const maxSpeed = 255;
    if (direction) {
      player.vx += direction * acceleration * dt;
      player.vx = Math.max(-maxSpeed, Math.min(maxSpeed, player.vx));
    } else {
      const friction = player.grounded ? 2100 : 460;
      player.vx += Math.sign(player.vx) * -Math.min(Math.abs(player.vx), friction * dt);
    }

    jumpBufferTimer = Math.max(0, jumpBufferTimer - dt);
    coyoteTimer = player.grounded
      ? COYOTE_TIME
      : Math.max(0, coyoteTimer - dt);
    if (jumpBufferTimer > 0 && (player.grounded || coyoteTimer > 0)) {
      spawnDust(player.x + player.w / 2, player.y + player.h, 4);
      playJumpSound();
      player.vy = JUMP_SPEED;
      player.grounded = false;
      player.riding = false;
      coyoteTimer = 0;
      jumpBufferTimer = 0;
    }

    const surfaces = solids.concat(obstacles, [{ x: platform.x, y: platform.y, w: platform.w, h: platform.h, kind: "platform" }]);
    const previousX = player.x;
    player.x += player.vx * dt;
    player.x = Math.max(0, Math.min(WIDTH - player.w, player.x));
    for (const surface of surfaces) {
      if (rectanglesOverlap(player, surface)) {
        if (player.vx > 0 && previousX + player.w <= surface.x) player.x = surface.x - player.w;
        else if (player.vx < 0 && previousX >= surface.x + surface.w) player.x = surface.x + surface.w;
        player.vx = 0;
      }
    }
    const previousY = player.y;
    const gravity = player.vy < 0
      ? keys.has("Space") || keys.has("KeyW") ? HELD_JUMP_GRAVITY : RELEASED_JUMP_GRAVITY
      : FALL_GRAVITY;
    player.vy = Math.min(MAX_FALL_SPEED, player.vy + gravity * dt);
    player.y += player.vy * dt;
    player.grounded = false;
    player.riding = false;

    playerState = "AIRBORNE";
    for (const surface of surfaces) {
      const overlapsX = player.x + player.w > surface.x && player.x < surface.x + surface.w;
      const newBottom = player.y + player.h;
      const surfaceBottom = surface.y + surface.h;
      if (overlapsX && player.vy >= 0 && previousY < surface.y && newBottom >= surface.y) {
        player.y = surface.y - player.h;
        player.vy = 0;
        player.grounded = true;
        player.riding = surface.kind === "platform";
        playerState = surface.kind === "platform"
          ? "PLATFORM"
          : surface.kind === "crate" ? "CRATE" : "GROUND";
      } else if (overlapsX && player.vy < 0 && previousY >= surfaceBottom && player.y <= surfaceBottom) {
        player.y = surfaceBottom;
        player.vy = 0;
      }
    }

    if (!wasGrounded && player.grounded) {
      spawnDust(player.x + player.w / 2, player.y + player.h, 7);
    }

    if (player.grounded && Math.abs(player.vx) > 18) {
      player.walkPhase += dt * (8 + Math.abs(player.vx) * 0.035);
    }

    if (player.y > HEIGHT + 80) {
      loseLife("You fell.");
      return;
    }

    for (const hazard of hazards) {
      const active = (time + hazard.phase) % HAZARD_CYCLE < HAZARD_ACTIVE_TIME;
      const hitbox = {
        x: hazard.x + 4,
        y: hazard.baseY - hazard.height,
        w: hazard.w - 8,
        h: hazard.height
      };
      if (active && rectanglesOverlap(player, hitbox)) {
        endGame("Hit by a steam vent!");
        return;
      }
    }

    const touchesGoal = rectanglesOverlap(player, goal);
    if (touchesGoal) {
      setLiftSound(false);
      gameStatus = GAME_STATUS.COMPLETED;
      playerState = "GOAL";
      keys.clear();
      status.textContent = "Level completed! Press R or ↻ to play again.";
      playWinSound();
    } else if (player.riding) {
      status.textContent = pressure >= PLATFORM_READY_PRESSURE
        ? "Platform raised—walk or jump to the far ledge!"
        : "You're riding the lift—walk or jump while it rises.";
    } else if (player.x > 292 && player.x < 682 && player.y > 320) {
      status.textContent = "Careful—the water is below! Adjust pressure while you ride.";
    } else {
      status.textContent = "Reach the goal flag on the far ledge.";
    }
    updateParticles(dt);
  }

  function roundedRect(x, y, w, h, radius) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
  }

  function drawBackground() {
    const sky = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    sky.addColorStop(0, "#123a52");
    sky.addColorStop(.58, "#1a5268");
    sky.addColorStop(1, "#0b3145");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    ctx.fillStyle = "#b5eff0";
    ctx.globalAlpha = .8;
    ctx.beginPath();
    ctx.arc(790, 91, 31, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.fillStyle = "#20536a";
    ctx.beginPath();
    ctx.moveTo(0, 342);
    ctx.lineTo(132, 212);
    ctx.lineTo(257, 342);
    ctx.lineTo(363, 235);
    ctx.lineTo(487, 350);
    ctx.lineTo(624, 224);
    ctx.lineTo(760, 350);
    ctx.lineTo(871, 248);
    ctx.lineTo(960, 337);
    ctx.lineTo(960, 450);
    ctx.lineTo(0, 450);
    ctx.closePath();
    ctx.fill();

    const water = ctx.createLinearGradient(0, 354, 0, 540);
    water.addColorStop(0, "#22b6cf");
    water.addColorStop(1, "#087194");
    ctx.fillStyle = water;
    const waterline = (x) => 354 + Math.sin(x * .025 + time * 2.1) * 2.3 +
      Math.sin(x * .06 - time * 1.3) * 1.1;
    ctx.beginPath();
    ctx.moveTo(292, waterline(292));
    for (let x = 304; x < 682; x += 12) ctx.lineTo(x, waterline(x));
    ctx.lineTo(682, waterline(682));
    ctx.lineTo(682, 540);
    ctx.lineTo(292, 540);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#9af4ed";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(292, waterline(292));
    for (let x = 304; x < 682; x += 12) ctx.lineTo(x, waterline(x));
    ctx.lineTo(682, waterline(682));
    ctx.stroke();
    ctx.fillStyle = "#87e8e8";
    ctx.globalAlpha = .62;
    for (let i = 0; i < 10; i++) {
      const x = ((i * 103 + time * (35 + i * 2)) % 440) + 270;
      const y = 374 + (i % 4) * 31 + Math.sin(time * 2 + i) * 4;
      ctx.fillRect(x, y, 24 + (i % 3) * 8, 2);
    }
    ctx.strokeStyle = "#b9ffff";
    ctx.lineWidth = 1;
    for (let i = 0; i < 7; i++) {
      const x = 310 + (i * 53) % 356 + Math.sin(time * 1.7 + i) * 5;
      const y = 520 - ((time * 26 + i * 31) % 155);
      ctx.beginPath();
      ctx.arc(x, y, 2 + (i % 2), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function drawTankAndPipes() {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#294e60";
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(789, 258);
    ctx.lineTo(789, 280);
    ctx.lineTo(640, 280);
    ctx.lineTo(640, 435);
    ctx.lineTo(468, 435);
    ctx.stroke();
    ctx.strokeStyle = "#56c9d5";
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(789, 258);
    ctx.lineTo(789, 280);
    ctx.lineTo(640, 280);
    ctx.lineTo(640, 435);
    ctx.lineTo(468, 435);
    ctx.stroke();
    ctx.fillStyle = "#d7ffff";
    ctx.globalAlpha = pressureRatio();
    for (let i = 0; i < 3; i++) {
      const flowX = 640 - ((time * 48 + i * 48) % 166);
      ctx.fillRect(flowX, 433, 8, 3);
    }
    ctx.globalAlpha = 1;

    ctx.fillStyle = "#b4d7d9";
    roundedRect(744, 111, 121, 152, 15);
    ctx.fill();
    ctx.fillStyle = "#284f60";
    roundedRect(752, 119, 105, 136, 10);
    ctx.fill();
    ctx.save();
    roundedRect(758, 125, 93, 124, 7);
    ctx.clip();
    const waterTop = 226 - pressureRatio() * 92;
    const tankWater = ctx.createLinearGradient(0, waterTop, 0, 249);
    tankWater.addColorStop(0, "#60e1e7");
    tankWater.addColorStop(1, "#138caf");
    ctx.fillStyle = tankWater;
    ctx.fillRect(758, waterTop, 93, 124);
    ctx.fillStyle = "#b8ffff99";
    for (let i = 0; i < 4; i++) {
      const waveX = 766 + ((i * 31 + time * 18) % 76);
      ctx.fillRect(waveX, waterTop + 6 + Math.sin(time * 2 + i) * 2, 14, 2);
    }
    ctx.strokeStyle = "#d7ffff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(761, waterTop + 2);
    ctx.lineTo(848, waterTop + 2);
    ctx.stroke();
    ctx.fillStyle = "#e7ffffcc";
    for (let i = 0; i < 6; i++) {
      ctx.fillRect(833, 132 + i * 20, i % 2 === 0 ? 12 : 7, 2);
    }
    ctx.restore();

    ctx.strokeStyle = "#d9f4e8";
    ctx.lineWidth = 3;
    roundedRect(758, 125, 93, 124, 7);
    ctx.stroke();
    ctx.fillStyle = "#d8edf0";
    ctx.fillRect(739, 106, 131, 10);
    ctx.fillRect(755, 261, 20, 7);
    ctx.fillStyle = "#294e60";
    ctx.fillRect(777, 268, 24, 7);
    ctx.fillStyle = "#d8f6f7";
    ctx.font = "bold 9px Trebuchet MS, sans-serif";
    ctx.fillText("RESERVOIR", 769, 143);
    ctx.textAlign = "center";
    ctx.font = "bold 10px Trebuchet MS, sans-serif";
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#07516b";
    ctx.strokeText(`${pressurePercent()}%`, 809, 242);
    ctx.fillStyle = "#f3ffff";
    ctx.fillText(`${pressurePercent()}%`, 809, 242);
    ctx.textAlign = "start";

    ctx.fillStyle = "#f3c76e";
    ctx.beginPath();
    ctx.arc(640, 280, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#355767";
    ctx.fillRect(637, 275, 6, 10);
  }

  function drawTerrain() {
    for (const ground of solids) {
      ctx.fillStyle = "#715e4e";
      ctx.fillRect(ground.x, ground.y, ground.w, ground.h);
      ctx.fillStyle = "#b3a078";
      ctx.fillRect(ground.x, ground.y, ground.w, 10);
      ctx.fillStyle = "#8b795f";
      for (let x = ground.x + 14; x < ground.x + ground.w; x += 38) {
        ctx.fillRect(x, ground.y + 27 + (x % 3) * 6, 15, 5);
        ctx.fillRect(x + 13, ground.y + 63, 8, 4);
      }
      ctx.fillStyle = "#61c5a5";
      for (let x = ground.x + 8; x < ground.x + ground.w; x += 28) {
        ctx.fillRect(x, ground.y - 3, 10, 4);
      }
    }

    ctx.fillStyle = "#294e60";
    ctx.fillRect(394, 258, 16, 194);
    ctx.fillRect(582, 258, 16, 194);
    ctx.fillStyle = "#5f8890";
    ctx.fillRect(399, 262, 5, 186);
    ctx.fillRect(588, 262, 5, 186);
  }

  function drawHazards() {
    for (const hazard of hazards) {
      const active = (time + hazard.phase) % HAZARD_CYCLE < HAZARD_ACTIVE_TIME;
      if (active) {
        const flicker = .65 + Math.sin(time * 21 + hazard.phase) * .12;
        ctx.globalAlpha = flicker;
        ctx.fillStyle = "#ff7853";
        ctx.beginPath();
        ctx.moveTo(hazard.x + 3, hazard.baseY - 7);
        ctx.quadraticCurveTo(
          hazard.x - 1,
          hazard.baseY - hazard.height * .45,
          hazard.x + hazard.w * .38,
          hazard.baseY - hazard.height
        );
        ctx.quadraticCurveTo(
          hazard.x + hazard.w * .65,
          hazard.baseY - hazard.height * .62,
          hazard.x + hazard.w - 3,
          hazard.baseY - 7
        );
        ctx.closePath();
        ctx.fill();

        ctx.globalAlpha = .8;
        ctx.fillStyle = "#d5ffff";
        ctx.beginPath();
        ctx.moveTo(hazard.x + 11, hazard.baseY - 8);
        ctx.quadraticCurveTo(
          hazard.x + 7,
          hazard.baseY - hazard.height * .45,
          hazard.x + hazard.w * .5,
          hazard.baseY - hazard.height * .82
        );
        ctx.quadraticCurveTo(
          hazard.x + hazard.w - 7,
          hazard.baseY - hazard.height * .48,
          hazard.x + hazard.w - 11,
          hazard.baseY - 8
        );
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      ctx.fillStyle = "#294e60";
      roundedRect(hazard.x, hazard.baseY - 10, hazard.w, 10, 3);
      ctx.fill();
      ctx.fillStyle = active ? "#ffb05f" : "#a8c9cb";
      ctx.fillRect(hazard.x + 4, hazard.baseY - 6, hazard.w - 8, 3);
      ctx.fillStyle = active ? "#ff684f" : "#597c83";
      ctx.beginPath();
      ctx.arc(hazard.x + hazard.w / 2, hazard.baseY - 12, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawHydraulicLift() {
    const center = platform.x + platform.w / 2;
    const barrelTop = 408;
    const platformBottom = platform.y + platform.h;
    const rodTop = Math.min(platformBottom, barrelTop);
    const rodHeight = Math.max(0, barrelTop - platformBottom);

    const rod = ctx.createLinearGradient(center - 10, 0, center + 10, 0);
    rod.addColorStop(0, "#527b89");
    rod.addColorStop(.45, "#d9eef0");
    rod.addColorStop(1, "#527b89");
    ctx.fillStyle = rod;
    ctx.fillRect(center - 10, rodTop, 20, rodHeight);
    ctx.fillStyle = "#f1ffff";
    ctx.fillRect(center - 2, rodTop, 4, rodHeight);

    ctx.fillStyle = "#294e60";
    roundedRect(center - 30, barrelTop, 60, 44, 7);
    ctx.fill();
    const barrel = ctx.createLinearGradient(center - 26, 0, center + 26, 0);
    barrel.addColorStop(0, "#47798a");
    barrel.addColorStop(.5, "#80aeb5");
    barrel.addColorStop(1, "#365f71");
    ctx.fillStyle = barrel;
    roundedRect(center - 24, barrelTop + 4, 48, 34, 5);
    ctx.fill();

    ctx.fillStyle = "#183e52";
    roundedRect(center + 12, barrelTop + 9, 7, 23, 3);
    ctx.fill();
    const fluidHeight = 19 * pressureRatio();
    if (fluidHeight > 0) {
      ctx.fillStyle = "#48d2df";
      roundedRect(center + 13, barrelTop + 30 - fluidHeight, 5, fluidHeight, 2);
      ctx.fill();
    }

    ctx.fillStyle = "#d0e7e7";
    roundedRect(center - 38, 444, 76, 11, 4);
    ctx.fill();
    ctx.fillStyle = "#294e60";
    ctx.fillRect(center - 31, 447, 6, 4);
    ctx.fillRect(center + 25, 447, 6, 4);
    ctx.fillStyle = "#5cdce5";
    roundedRect(center - 35, 429, 12, 12, 3);
    ctx.fill();
  }

  function drawObstacles() {
    for (const obstacle of obstacles) {
      ctx.fillStyle = "#523c33";
      ctx.fillRect(obstacle.x, obstacle.y, obstacle.w, obstacle.h);
      ctx.fillStyle = "#98734e";
      ctx.fillRect(obstacle.x + 3, obstacle.y + 3, obstacle.w - 6, obstacle.h - 6);
      ctx.fillStyle = "#604833";
      ctx.fillRect(obstacle.x + 5, obstacle.y + 5, 5, obstacle.h - 10);
      ctx.fillRect(obstacle.x + obstacle.w - 10, obstacle.y + 5, 5, obstacle.h - 10);
      ctx.fillRect(obstacle.x + 7, obstacle.y + 7, obstacle.w - 14, 4);
      ctx.fillStyle = "#d2b37a";
      ctx.fillRect(obstacle.x + 2, obstacle.y + 1, obstacle.w - 4, 3);
    }
  }

  function drawPressureGauge() {
    ctx.fillStyle = "#092537cc";
    roundedRect(22, 20, 350, 132, 12);
    ctx.fill();
    ctx.strokeStyle = "#77cfdd";
    ctx.lineWidth = 2;
    roundedRect(22, 20, 350, 132, 12);
    ctx.stroke();
    ctx.fillStyle = "#e7faff";
    ctx.font = "bold 14px Trebuchet MS, sans-serif";
    ctx.fillText("WATER PRESSURE", 38, 45);
    ctx.textAlign = "right";
    ctx.fillText(`${pressurePercent()}%`, 354, 45);
    ctx.textAlign = "start";
    ctx.fillStyle = "#214b5e";
    roundedRect(38, 58, 316, 17, 7);
    ctx.fill();
    const fill = ctx.createLinearGradient(38, 0, 354, 0);
    fill.addColorStop(0, "#35d6dd");
    fill.addColorStop(1, "#a9fae7");
    ctx.fillStyle = fill;
    roundedRect(38, 58, 316 * pressureRatio(), 17, 7);
    ctx.fill();
    ctx.fillStyle = "#09253799";
    for (let i = 0; i <= 4; i++) {
      ctx.fillRect(38 + 79 * i, 58, 1, 17);
    }
    ctx.fillStyle = "#b2d8e2";
    ctx.font = "11px Trebuchet MS, sans-serif";
    ctx.fillText(`${PRESSURE_MIN}%`, 38, 91);
    ctx.textAlign = "center";
    ctx.fillText("E/↑ PUMP · Q/↓ RELEASE", 196, 91);
    ctx.textAlign = "right";
    ctx.fillText(`${PRESSURE_MAX}%`, 354, 91);
    ctx.textAlign = "start";
    ctx.fillStyle = "#e7faff";
    ctx.font = "bold 11px Trebuchet MS, sans-serif";
    ctx.fillText(`LIVES: ${lives}`, 38, 112);
    ctx.fillText(`PLAYER: ${playerState}`, 132, 112);
    ctx.font = "bold 10px Trebuchet MS, sans-serif";
    ctx.fillText(`PLATFORM HEIGHT: ${Math.round(platform.low - platform.y)} / ${platform.low - platform.high}px`, 38, 137);
    ctx.textAlign = "right";
    ctx.fillText(`STATUS: ${GAME_STATUS_LABELS[gameStatus]}`, 354, 137);
    ctx.textAlign = "start";
  }

  function drawPlatform() {
    ctx.fillStyle = "#2b6e80";
    ctx.fillRect(platform.x + 12, platform.y + platform.h, platform.w - 24, 12);
    ctx.fillStyle = "#d4b87b";
    roundedRect(platform.x, platform.y, platform.w, platform.h, 5);
    ctx.fill();
    ctx.fillStyle = "#eff0bf";
    roundedRect(platform.x + 4, platform.y + 2, platform.w - 8, 5, 3);
    ctx.fill();
    ctx.fillStyle = "#478b90";
    for (let x = platform.x + 18; x < platform.x + platform.w - 8; x += 30) {
      ctx.fillRect(x, platform.y + 12, 12, 5);
    }

    ctx.fillStyle = "#66e2e8";
    ctx.globalAlpha = .45 + pressureRatio() * .35;
    ctx.beginPath();
    ctx.ellipse(platform.x + platform.w / 2, platform.y + 37, 45, 9 + Math.sin(time * 5) * 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawPlayer() {
    const centerX = player.x + player.w / 2;
    const y = player.y;
    const moving = player.grounded ? Math.min(1, Math.abs(player.vx) / 85) : 0;
    const stride = Math.sin(player.walkPhase) * 4 * moving;
    const armSwing = Math.sin(player.walkPhase) * 3 * moving;
    const airborne = !player.grounded;

    ctx.fillStyle = "#09233188";
    ctx.beginPath();
    ctx.ellipse(centerX, y + player.h + 1, 15, 3, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(centerX, y);
    ctx.scale(player.facing * 1.15, 1);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    ctx.fillStyle = "#176478";
    roundedRect(-12, 19, 7, 14, 3);
    ctx.fill();
    ctx.fillStyle = "#58d2d7";
    ctx.fillRect(-10, 22, 3, 3);

    ctx.strokeStyle = "#173b4a";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-4, 31);
    ctx.lineTo(-5 - stride, airborne ? 40 : 41);
    ctx.moveTo(4, 31);
    ctx.lineTo(5 + stride, airborne ? 38 : 41);
    ctx.stroke();
    ctx.strokeStyle = "#f0ca82";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-5 - stride, airborne ? 40 : 41);
    ctx.lineTo(-2 - stride, airborne ? 41 : 42);
    ctx.moveTo(5 + stride, airborne ? 38 : 41);
    ctx.lineTo(8 + stride, airborne ? 39 : 42);
    ctx.stroke();

    ctx.strokeStyle = "#e8a66f";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-8, 19);
    ctx.lineTo(-10 - armSwing, airborne ? 23 : 27);
    ctx.lineTo(-9 - armSwing, airborne ? 27 : 31);
    ctx.moveTo(8, 19);
    ctx.lineTo(10 + armSwing, airborne ? 22 : 27);
    ctx.lineTo(9 + armSwing, airborne ? 26 : 31);
    ctx.stroke();

    ctx.fillStyle = "#e87959";
    roundedRect(-9, 15, 18, 19, 5);
    ctx.fill();
    ctx.fillStyle = "#f8b36e";
    ctx.fillRect(-1, 19, 2, 12);
    ctx.fillStyle = "#fff0bd";
    ctx.fillRect(-5, 23, 3, 3);
    ctx.fillRect(2, 23, 3, 3);

    ctx.fillStyle = "#f3b77b";
    roundedRect(-7, 1, 14, 16, 6);
    ctx.fill();
    ctx.fillStyle = "#33434a";
    roundedRect(-8, 0, 16, 7, 5);
    ctx.fill();
    ctx.fillRect(-8, 4, 4, 7);
    ctx.fillStyle = "#f4d184";
    ctx.fillRect(-6, 5, 13, 2);
    ctx.fillStyle = "#183743";
    ctx.fillRect(3, 8, 2, 3);
    ctx.fillStyle = "#fff0dc";
    ctx.fillRect(4, 8, 1, 1);

    ctx.restore();
  }

  function drawGoal() {
    const pulse = .65 + Math.sin(time * 4) * .2;
    ctx.globalAlpha = pulse;
    ctx.fillStyle = "#58edc7";
    ctx.shadowColor = "#62ffd0";
    ctx.shadowBlur = 18;
    roundedRect(goal.x - 7, 326, goal.w + 14, 8, 4);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.globalAlpha = 1;
    const poleX = goal.x + goal.w / 2;
    const poleTop = 244;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#554a37";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(poleX, 328);
    ctx.lineTo(poleX, poleTop);
    ctx.stroke();
    ctx.strokeStyle = "#f4d893";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(poleX - 1, 324);
    ctx.lineTo(poleX - 1, poleTop + 2);
    ctx.stroke();

    const wave = Math.sin(time * 5) * 3;
    const flag = ctx.createLinearGradient(poleX, 0, poleX + 30, 0);
    flag.addColorStop(0, "#83f7d8");
    flag.addColorStop(1, "#21bdaf");
    ctx.fillStyle = flag;
    ctx.beginPath();
    ctx.moveTo(poleX + 3, poleTop + 4);
    ctx.quadraticCurveTo(poleX + 16, poleTop + wave, poleX + 29, poleTop + 8);
    ctx.lineTo(poleX + 26, poleTop + 25 + wave);
    ctx.quadraticCurveTo(poleX + 14, poleTop + 19, poleX + 3, poleTop + 27);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#d0fff0";
    ctx.font = "bold 11px Trebuchet MS, sans-serif";
    ctx.fillText("GOAL", goal.x + 12, 316);
  }

  function draw() {
    drawBackground();
    drawTankAndPipes();
    drawTerrain();
    drawHazards();
    drawHydraulicLift();
    drawObstacles();
    drawGoal();
    drawPlatform();
    drawParticles();
    drawPlayer();
    drawPressureGauge();

    if (gameStatus !== GAME_STATUS.PLAYING) {
      const completed = gameStatus === GAME_STATUS.COMPLETED;
      const paused = gameStatus === GAME_STATUS.PAUSED;
      ctx.fillStyle = "#062537cc";
      roundedRect(281, 184, 398, 120, 18);
      ctx.fill();
      ctx.strokeStyle = paused ? "#75e5f3" : "#6bedd9";
      ctx.lineWidth = 2;
      roundedRect(281, 184, 398, 120, 18);
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.fillStyle = completed ? "#a8ffe5" : paused ? "#a8e8f4" : "#ffd2a8";
      ctx.font = "bold 31px Trebuchet MS, sans-serif";
      ctx.fillText(
        completed ? "LEVEL COMPLETED!" : paused ? "PAUSED" : "GAME OVER",
        WIDTH / 2,
        232
      );
      ctx.fillStyle = "#e5f8ff";
      ctx.font = "16px Trebuchet MS, sans-serif";
      ctx.fillText(
        completed
          ? "You reached the goal flag."
          : paused ? "Press P or ↻ to resume." : `${gameOverReason} Press R or ↻ to try again.`,
        WIDTH / 2,
        266
      );
      ctx.textAlign = "start";
    }
  }

  function frame(now) {
    const dt = Math.min((now - lastTime) / 1000 || 0, 1 / 30);
    lastTime = now;
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
})();
