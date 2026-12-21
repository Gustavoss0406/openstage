// A starting point with Phaser (vendor/phaser.js, no network needed): a short platformer. Run with the arrow keys or
// A/D, jump with Up, W or Space (on a touch screen: hold the left or right side to run, tap the top half to jump), and
// collect the coins. The art is in assets/ (hero.png: three 32×32 frames, idle and two steps; tiles.png: grass, dirt,
// stone and coin). Replace it with the real game, and its art with pictures from `omg assets search` or
// `omg model sprites` (the OpenStage Skill says how). Phaser's docs: https://docs.phaser.io
import Phaser from "phaser";

const TILE = 32;
// The level, one character per tile: G grass, D dirt, S stone, C coin, P where the player starts.
const LEVEL = [
  "..................................................",
  "..................................................",
  "...........................C......................",
  "..........................SSS.....C.C.............",
  "....................C.............SSSS......C.....",
  "..........C.C......SSS.....................SSS....",
  "..........SSSS.............C.C....................",
  ".....C.....................SSSS..........C........",
  "..P.......................................S.......",
  "GGGGGGGGGGGGGGGGG...GGGGGGGGGGGGGGG...GGGGGGGGGGGG",
  "DDDDDDDDDDDDDDDDD...DDDDDDDDDDDDDDD...DDDDDDDDDDDD",
];

// How the hero moves, in pixels a second (gravity, a second squared), and its body: used by the physics below and by
// the level's description at the end, so a change here is checked too.
const RUN = 200;
const JUMP = 460;
const GRAVITY = 1100;
const BODY = [18, 28];

const state = { score: 0, coins: 0, onGround: false, won: false, failed: "" };
let player;

class Play extends Phaser.Scene {
  preload() {
    this.load.spritesheet("hero", "assets/hero.png", { frameWidth: TILE, frameHeight: TILE });
    this.load.spritesheet("tiles", "assets/tiles.png", { frameWidth: TILE, frameHeight: TILE });
    // A missing picture is said on screen and in the playtest, not left as Phaser's green box.
    this.load.on("loaderror", (file) => (state.failed = `Couldn't load ${file.src}`));
  }

  create() {
    if (state.failed) {
      this.add.text(16, 16, [state.failed, "Put the file back in assets/ or change its name in game.js."], { fontFamily: "system-ui, sans-serif", fontSize: "18px", color: "#ffffff" });
      return;
    }
    const width = LEVEL[0].length * TILE;
    const height = LEVEL.length * TILE;
    this.physics.world.setBounds(0, 0, width, height + TILE * 4);
    // Whole-number zoom keeps the pixels square and shows at least 12 tiles across; the level sits on the bottom of
    // the screen however tall it is.
    const fit = () => {
      const camera = this.cameras.main;
      this.cameras.cameras[1]?.setSize(this.scale.width, this.scale.height);
      camera.setZoom(Math.max(1, Math.min(Math.floor(this.scale.height / height), Math.floor(this.scale.width / (TILE * 12)))));
      const seen = this.scale.height / camera.zoom;
      camera.setBounds(0, Math.min(0, height - seen), width, Math.max(height, seen));
    };
    fit();
    this.scale.on("resize", fit);
    this.events.once("shutdown", () => this.scale.off("resize", fit));

    const ground = this.physics.add.staticGroup();
    const coins = this.physics.add.staticGroup();
    LEVEL.forEach((row, y) =>
      [...row].forEach((cell, x) => {
        const at = [x * TILE + TILE / 2, y * TILE + TILE / 2];
        if (cell === "G" || cell === "D" || cell === "S") ground.create(...at, "tiles", { G: 0, D: 1, S: 2 }[cell]);
        if (cell === "C") coins.create(...at, "tiles", 3).setCircle(10, 6, 6);
        if (cell === "P") this.spawn = { x: at[0], y: at[1] };
      }),
    );
    state.coins = coins.countActive();

    this.anims.create({ key: "walk", frames: this.anims.generateFrameNumbers("hero", { frames: [1, 2] }), frameRate: 8, repeat: -1 });
    player = this.physics.add.sprite(this.spawn.x, this.spawn.y, "hero", 0).setCollideWorldBounds(true);
    // The body is narrower than the picture, so the hero fits through one-tile gaps.
    player.body.setSize(...BODY).setOffset((TILE - BODY[0]) / 2, TILE - BODY[1]);
    this.physics.add.collider(player, ground);
    this.physics.add.overlap(player, coins, (_player, coin) => {
      coin.disableBody(true, true);
      state.score += 1;
      this.tweens.add({ targets: player, scaleX: 1.2, scaleY: 1.2, duration: 80, yoyo: true });
      this.scoreText.setText(`Coins ${state.score} / ${state.coins}`);
      if (state.score === state.coins) {
        state.won = true;
        this.hint.setText("All the coins! Press R to play again").setVisible(true);
      }
    });
    this.cameras.main.startFollow(player, true, 0.15, 0.15);

    const text = { fontFamily: "system-ui, sans-serif", color: "#ffffff", stroke: "#00000066", strokeThickness: 4 };
    this.scoreText = this.add.text(16, 14, `Coins 0 / ${state.coins}`, { ...text, fontSize: "20px", fontStyle: "bold" });
    const touch = this.sys.game.device.input.touch;
    this.hint = this.add.text(16, 44, touch ? "Hold left or right to run, tap the top half to jump" : "Arrows or A/D to run, Up, W or Space to jump", { ...text, fontSize: "15px" });
    // The words get their own camera, so the world's zoom doesn't scale them or push them off the screen.
    const hud = [this.scoreText, this.hint];
    this.cameras.main.ignore(hud);
    this.cameras.add(0, 0, this.scale.width, this.scale.height).ignore(this.children.list.filter((each) => !hud.includes(each)));
    this.keys = this.input.keyboard.addKeys("UP,LEFT,RIGHT,W,A,D,SPACE,R");
  }

  update() {
    if (!player) return;
    if (Phaser.Input.Keyboard.JustDown(this.keys.R)) {
      state.score = 0;
      state.won = false;
      this.scene.restart();
      return;
    }
    const keys = this.keys;
    const pointer = this.input.activePointer;
    const half = this.scale.width / 2;
    const left = keys.LEFT.isDown || keys.A.isDown || (pointer.isDown && pointer.y > this.scale.height / 2 && pointer.x < half);
    const right = keys.RIGHT.isDown || keys.D.isDown || (pointer.isDown && pointer.y > this.scale.height / 2 && pointer.x >= half);
    const jump = keys.UP.isDown || keys.W.isDown || keys.SPACE.isDown || (pointer.isDown && pointer.y <= this.scale.height / 2);
    state.onGround = player.body.blocked.down;

    player.setVelocityX((right - left) * RUN);
    if (jump && state.onGround) player.setVelocityY(-JUMP);
    if (left !== right) player.setFlipX(left);
    // In the air: a step frame; on the ground: walking while running, standing otherwise.
    if (state.onGround && left !== right) player.anims.play("walk", true);
    else {
      player.anims.stop();
      player.setFrame(state.onGround ? 0 : 1);
    }
    if ((left || right || jump) && !state.won) this.hint.setVisible(false);
    // Falling into a gap puts the hero back at the start; the coins stay collected.
    if (player.y > LEVEL.length * TILE + TILE) player.setPosition(this.spawn.x, this.spawn.y).setVelocity(0, 0);
  }
}

new Phaser.Game({
  type: Phaser.AUTO,
  backgroundColor: "#8fd3ff",
  pixelArt: true,
  scale: { mode: Phaser.Scale.RESIZE, width: innerWidth, height: innerHeight },
  physics: { default: "arcade", arcade: { gravity: { y: GRAVITY } } },
  scene: Play,
});

// The level as `omg play` reads it, to prove it can be beaten from the start to its far end, or say where a player
// gets stuck. Keep it in step with LEVEL and the movement above.
const startRow = LEVEL.findIndex((row) => row.includes("P"));
window.__TIBUM_LEVEL__ = {
  tile: TILE,
  rows: LEVEL,
  solid: "GDS",
  start: [LEVEL[startRow].indexOf("P"), startRow],
  goal: [LEVEL[0].length - 1, startRow],
  player: BODY,
  run: RUN,
  jump: JUMP,
  gravity: GRAVITY,
};

// What `omg play` reports as the game's state.
window.__TIBUM_PLAYTEST__ = () => ({ ...state, failed: state.failed || undefined, player: player ? { x: Math.round(player.x), y: Math.round(player.y) } : null });
