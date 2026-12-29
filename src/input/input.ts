import { device } from './device';

export type ButtonAction = 'run' | 'graze' | 'bleat' | 'aim' | 'fire' | 'jump' | 'dance' | 'grab' | 'shear';

/** Quanto pesa il trascinamento del dito rispetto al mouse. */
const TOUCH_LOOK = 1.4;
/** Il mouse fa molti più pixel di un dito: più lento, più preciso. */
const MOUSE_LOOK = 0.45;
/** Senza aggancio il mouse si ferma al bordo: in questa fascia (parte della larghezza) la visuale continua a girare. */
const EDGE = 0.07;
/** Quanto gira al bordo, in pixel di mouse al secondo. */
const EDGE_SPEED = 900;
/** Un aggancio perso così presto (ms) è un rifiuto del browser, non Esc. */
const LOCK_MIN = 700;
/** Dopo il colpo sparato col clic la mira resta su ancora un attimo (ms). */
const CLICK_LINGER = 500;
/** Sotto questo spostamento il tocco su SPARA resta un tocco (px). */
const FIRE_SLOP = 6;

/**
 * Raccoglie l'input touch, tastiera e mouse in uno stato unico che il gioco
 * converte in Command per la simulazione.
 */
export class Input {
  moveX = 0;
  moveY = 0;
  runToggle = false;
  grazeToggle = false;
  aimToggle = false;
  private bleatEdge = false;
  private fireEdge = false;
  private jumpEdge = false;
  private danceEdge = false;
  private grabEdge = false;
  private shearEdge = false;
  /** Tocchi per divincolarsi non ancora letti. */
  private taps = 0;
  private wriggling = false;
  private lookDX = 0;
  private lookDY = 0;
  private zoomD = 0;
  private keys = new Set<string>();
  private mouseAim = false;
  /** Tasto sinistro o F: estrae, spara appena pronta e rimette via da sola. */
  private quickAim = false;
  private quickHeld = false;
  /** Quando il colpo del clic è partito, 0 se non ancora. */
  private quickShotAt = 0;
  /** Dov'è il mouse sul pascolo quando il browser non lo aggancia. */
  private mouse: { x: number; y: number } | null = null;
  private edgeAt = 0;
  /** Quando l'aggancio è stato ottenuto, 0 se non c'è. */
  private lockedAt = 0;
  /** Il browser non concede l'aggancio: si gioca senza e non lo si chiede più. */
  private lockRefused = false;
  /** L'aggancio l'ha tolto il gioco, non chi gioca: non deve mettere in pausa. */
  private letGo = false;
  /** Eliminati o a partita finita: il mouse torna una freccia per premere i pulsanti. */
  private watching = false;
  private joyId: number | null = null;
  private joyOX = 0;
  private joyOY = 0;
  private looks = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  /** Dito che tiene premuto SPARA: trascinandolo si corregge la mira. */
  private fireId: number | null = null;
  private fireX = 0;
  private fireY = 0;
  private fireDrag = false;
  enabled = false;
  sensitivity = 1;
  onPause: (() => void) | null = null;
  onDebug: (() => void) | null = null;
  onAction: ((a: ButtonAction) => void) | null = null;
  private readonly joyRadius = 60;

  constructor(
    private readonly layer: HTMLElement,
    private readonly joyBase: HTMLElement,
    private readonly joyKnob: HTMLElement,
    private readonly canvas: HTMLCanvasElement,
  ) {
    // In braccio a un altro ogni tocco conta, anche sopra un pulsante. Prima di tutti: i pulsanti fermano l'evento.
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') this.wriggle();
    }, true);
    window.addEventListener('mousedown', () => {
      // Sul telefono arriva anche dopo ogni tocco: conterebbe doppio.
      if (device.pc) this.wriggle();
    }, true);
    layer.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.move(e), { passive: false });
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', (e) => this.up(e));
    window.addEventListener('keydown', (e) => this.key(e, true));
    window.addEventListener('keyup', (e) => this.key(e, false));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseAim = false;
      this.quickHeld = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.enabled || !device.pc) return;
      if (this.watching) {
        this.dragLook(e);
        return;
      }
      if (this.captured) {
        this.lookDX += e.movementX * MOUSE_LOOK;
        this.lookDY += e.movementY * MOUSE_LOOK;
      } else this.freeLook(e);
    });
    window.addEventListener('mousedown', (e) => {
      // Senza aggancio vale lo stesso, purché non si stia premendo un pulsante.
      if (!this.enabled || !(this.captured || (device.pc && e.target === this.layer))) return;
      if (this.watching) {
        this.mouse = { x: e.clientX, y: e.clientY };
        return;
      }
      if (e.button === 2) this.mouseAim = true;
      if (e.button === 0) this.quickFire();
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) this.mouseAim = false;
      if (e.button === 0) this.quickHeld = false;
    });
    document.documentElement.addEventListener('mouseleave', () => (this.mouse = null));
    document.addEventListener('pointerlockchange', () => {
      this.mouse = null;
      if (!this.captured) return;
      this.letGo = false;
      this.lockedAt = performance.now();
      // Concesso in ritardo, quando ormai si guarda soltanto.
      if (this.watching) this.releasePointerLock();
    });
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('wheel', (e) => {
      if (!this.enabled) return;
      // Senza questo, sul touchpad si ingrandirebbe la pagina o si tornerebbe indietro.
      e.preventDefault();
      // Firefox conta in righe, gli altri in pixel.
      this.zoomD += e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 0.33 : 0.01);
    }, { passive: false });
  }

  bindButton(el: HTMLElement, action: ButtonAction): void {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!this.enabled) return;
      this.press(action);
      el.classList.add('pressed');
    });
    const release = () => el.classList.remove('pressed');
    el.addEventListener('pointerup', release);
    el.addEventListener('pointerleave', release);
    el.addEventListener('pointercancel', release);
  }

  /**
   * SPARA: si tiene premuto, si trascina per correggere la mira e il colpo parte
   * al rilascio. Se il sistema interrompe il tocco non si spara.
   */
  bindFire(el: HTMLElement): void {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!this.enabled || this.fireId !== null) return;
      el.classList.add('pressed');
      if (e.pointerType === 'mouse') {
        this.quickFire();
        return;
      }
      el.setPointerCapture(e.pointerId);
      this.fireId = e.pointerId;
      this.fireX = e.clientX;
      this.fireY = e.clientY;
      this.fireDrag = false;
    });
    const end = (e: PointerEvent, fire: boolean) => {
      el.classList.remove('pressed');
      this.quickHeld = false;
      if (e.pointerId !== this.fireId) return;
      this.fireId = null;
      if (fire && this.enabled) this.press('fire');
    };
    el.addEventListener('pointerup', (e) => end(e, true));
    el.addEventListener('pointercancel', (e) => end(e, false));
  }

  /** Spara dove punta il mouse, estraendo la pistola se serve. */
  private quickFire(): void {
    this.quickAim = true;
    this.quickHeld = true;
    this.quickShotAt = 0;
    this.press('fire');
  }

  /** Il gioco avvisa che il colpo è partito. */
  shotFired(): void {
    this.quickShotAt = performance.now();
  }

  /** Il mouse libero muove la visuale con i suoi spostamenti, e al bordo la fa girare. */
  private freeLook(e: MouseEvent): void {
    const last = this.mouse;
    if (last) {
      this.lookDX += (e.clientX - last.x) * MOUSE_LOOK;
      this.lookDY += (e.clientY - last.y) * MOUSE_LOOK;
    } else this.edgeAt = performance.now();
    this.mouse = { x: e.clientX, y: e.clientY };
  }

  /** Mentre si guarda, la visuale gira solo trascinando: andare verso un pulsante non deve spostarla. */
  private dragLook(e: MouseEvent): void {
    if (!e.buttons) this.mouse = null;
    if (!this.mouse) return;
    this.lookDX += (e.clientX - this.mouse.x) * TOUCH_LOOK;
    this.lookDY += (e.clientY - this.mouse.y) * TOUCH_LOOK;
    this.mouse = { x: e.clientX, y: e.clientY };
  }

  private edgeTurn(): void {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.edgeAt) / 1000);
    this.edgeAt = now;
    if (!this.mouse || !this.enabled || !device.pc || this.captured || this.watching) return;
    const w = window.innerWidth;
    const band = w * EDGE;
    const { x, y } = this.mouse;
    const side = x < band ? x / band - 1 : x > w - band ? 1 - (w - x) / band : 0;
    // Sopra un pulsante si sta per premerlo, non si gira.
    if (side && document.elementFromPoint(x, y) === this.layer) this.lookDX += side * EDGE_SPEED * MOUSE_LOOK * dt;
  }

  /**
   * Chiede di agganciare il mouse, così non si ferma al bordo. È solo una comodità: il browser può
   * rifiutare o non rispondere, quindi mira e sparo non devono mai dipenderne.
   */
  capture(): void {
    if (!device.pc || this.watching || this.captured || this.lockRefused || !this.canvas.requestPointerLock) return;
    try {
      const r = this.canvas.requestPointerLock() as unknown;
      if (r instanceof Promise) r.catch(() => undefined);
    } catch {
      /* si gioca con il mouse libero */
    }
  }

  private get captured(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  /** L'aggancio è finito: vero se l'ha chiuso chi gioca (Esc), falso se il browser l'ha tolto subito. */
  lockEndedByPlayer(): boolean {
    const held = this.lockedAt > 0 && performance.now() - this.lockedAt >= LOCK_MIN;
    this.lockedAt = 0;
    if (this.letGo) return false;
    if (!held) this.lockRefused = true;
    return held;
  }

  /** Si sta correndo, col pulsante o con Shift. */
  get running(): boolean {
    return this.runToggle || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  /** Preso in braccio: finché dura i pulsanti non fanno altro che divincolarsi. */
  set held(on: boolean) {
    if (on === this.wriggling) return;
    this.wriggling = on;
    this.taps = 0;
    if (!on) return;
    this.runToggle = false;
    this.grazeToggle = false;
  }

  private wriggle(): void {
    if (this.enabled && this.wriggling) this.taps = Math.min(4, this.taps + 1);
  }

  press(action: ButtonAction): void {
    if (this.wriggling) return;
    switch (action) {
      case 'run':
        // In mira non si corre: CORRI abbassa la pistola e parte, anche se era già acceso.
        this.runToggle = this.aimToggle || !this.runToggle;
        this.aimToggle = false;
        if (this.runToggle) this.grazeToggle = false;
        break;
      case 'graze':
        this.grazeToggle = !this.grazeToggle;
        if (this.grazeToggle) this.runToggle = false;
        break;
      case 'bleat':
        this.bleatEdge = true;
        break;
      case 'aim':
        this.aimToggle = !this.aimToggle;
        break;
      case 'fire':
        this.fireEdge = true;
        break;
      case 'jump':
        this.jumpEdge = true;
        break;
      case 'dance':
        // Si balla da fermi o al passo: corsa e brucata si interrompono.
        this.danceEdge = true;
        this.runToggle = false;
        this.grazeToggle = false;
        break;
      case 'shear':
        // Si tosa da fermi e senza pistola in mano.
        this.shearEdge = true;
        this.runToggle = false;
        this.grazeToggle = false;
        break;
      case 'grab':
        this.grabEdge = true;
        this.runToggle = false;
        this.grazeToggle = false;
        break;
    }
    this.onAction?.(action);
  }

  private down(e: PointerEvent): void {
    if (!this.enabled) return;
    if (e.pointerType === 'mouse') {
      this.capture();
      return;
    }
    e.preventDefault();
    const leftZone = e.clientX < window.innerWidth * 0.42;
    if (leftZone && this.joyId === null) {
      this.joyId = e.pointerId;
      this.joyOX = e.clientX;
      this.joyOY = e.clientY;
      this.joyBase.style.display = 'block';
      this.joyBase.style.left = `${e.clientX}px`;
      this.joyBase.style.top = `${e.clientY}px`;
      this.setKnob(0, 0);
    } else {
      this.looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.looks.size === 2) this.pinchDist = this.pinchDistance();
    }
  }

  private pinchDistance(): number {
    const [a, b] = [...this.looks.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private move(e: PointerEvent): void {
    if (e.pointerId === this.joyId) {
      e.preventDefault();
      let dx = e.clientX - this.joyOX;
      let dy = e.clientY - this.joyOY;
      const d = Math.hypot(dx, dy);
      if (d > this.joyRadius) {
        // Il joystick "segue" il dito oltre il bordo.
        this.joyOX += (dx / d) * (d - this.joyRadius);
        this.joyOY += (dy / d) * (d - this.joyRadius);
        this.joyBase.style.left = `${this.joyOX}px`;
        this.joyBase.style.top = `${this.joyOY}px`;
        dx = e.clientX - this.joyOX;
        dy = e.clientY - this.joyOY;
      }
      this.moveX = dx / this.joyRadius;
      this.moveY = -dy / this.joyRadius;
      const m = Math.hypot(this.moveX, this.moveY);
      if (m < 0.12) {
        this.moveX = 0;
        this.moveY = 0;
      }
      this.setKnob(dx, dy);
      return;
    }
    if (e.pointerId === this.fireId) {
      e.preventDefault();
      // Un tocco secco non deve spostare la mira.
      if (!this.fireDrag && Math.hypot(e.clientX - this.fireX, e.clientY - this.fireY) < FIRE_SLOP) return;
      if (this.fireDrag) {
        this.lookDX += (e.clientX - this.fireX) * TOUCH_LOOK;
        this.lookDY += (e.clientY - this.fireY) * TOUCH_LOOK;
      }
      this.fireDrag = true;
      this.fireX = e.clientX;
      this.fireY = e.clientY;
      return;
    }
    const l = this.looks.get(e.pointerId);
    if (!l) return;
    e.preventDefault();
    if (this.looks.size === 2) {
      l.x = e.clientX;
      l.y = e.clientY;
      const d = this.pinchDistance();
      this.zoomD -= (d - this.pinchDist) * 0.03;
      this.pinchDist = d;
      return;
    }
    this.lookDX += (e.clientX - l.x) * TOUCH_LOOK;
    this.lookDY += (e.clientY - l.y) * TOUCH_LOOK;
    l.x = e.clientX;
    l.y = e.clientY;
  }

  private up(e: PointerEvent): void {
    if (e.pointerId === this.joyId) {
      this.joyId = null;
      this.moveX = 0;
      this.moveY = 0;
      this.joyBase.style.display = 'none';
      this.runToggle = false;
    }
    this.looks.delete(e.pointerId);
  }

  private setKnob(dx: number, dy: number): void {
    this.joyKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  }

  private key(e: KeyboardEvent, down: boolean): void {
    const k = e.code;
    if (down) {
      if (k === 'Backquote' || k === 'F2') {
        this.onDebug?.();
        e.preventDefault();
        return;
      }
      if (!this.enabled) return;
      if (k === 'Escape' || k === 'KeyP') {
        this.onPause?.();
        return;
      }
      if (!this.keys.has(k)) {
        this.wriggle();
        if (k === 'KeyE') this.press('bleat');
        if (k === 'KeyQ' || k === 'KeyC') this.press('graze');
        if (k === 'Space') this.press('jump');
        if (k === 'KeyB') this.press('dance');
        if (k === 'KeyV') this.press('grab');
        if (k === 'KeyT') this.press('shear');
        if (k === 'KeyR') this.press('aim');
        if (k === 'KeyF' || k === 'Enter') this.quickFire();
      }
      this.keys.add(k);
      if (k.startsWith('Arrow') || k === 'Space') e.preventDefault();
    } else {
      this.keys.delete(k);
      if (k === 'KeyF' || k === 'Enter') this.quickHeld = false;
    }
  }

  /** Movimento combinato (x destra, y avanti), modulo 0..1. */
  getMove(): { x: number; y: number; run: boolean } {
    let x = this.moveX;
    let y = this.moveY;
    const kx = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const ky = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    if (kx || ky) {
      const l = Math.hypot(kx, ky);
      x = kx / l;
      y = ky / l;
    }
    const m = Math.hypot(x, y);
    if (m > 1) {
      x /= m;
      y /= m;
    }
    const run = this.running && m > 0.05;
    if (m > 0.2 && this.grazeToggle) this.grazeToggle = false;
    return { x, y, run };
  }

  get aiming(): boolean {
    if (this.quickAim && this.quickShotAt && !this.quickHeld && performance.now() - this.quickShotAt > CLICK_LINGER) this.quickAim = false;
    return this.aimToggle || this.mouseAim || this.quickAim;
  }

  consumeLook(): { dx: number; dy: number; zoom: number } {
    this.edgeTurn();
    const r = { dx: this.lookDX * this.sensitivity, dy: this.lookDY * this.sensitivity, zoom: this.zoomD };
    this.lookDX = 0;
    this.lookDY = 0;
    this.zoomD = 0;
    return r;
  }

  /** Con le zampe occupate non si mira: la pistola non deve uscire da sola appena tornano libere. */
  lowerGun(): void {
    this.aimToggle = false;
    this.mouseAim = false;
    this.quickAim = false;
  }

  consumeEdges(): { bleat: boolean; fire: boolean; jump: boolean; dance: boolean; grab: boolean; shear: boolean; struggle: boolean } {
    const r = { bleat: this.bleatEdge, fire: this.fireEdge, jump: this.jumpEdge, dance: this.danceEdge, grab: this.grabEdge, shear: this.shearEdge, struggle: this.taps > 0 };
    if (this.taps > 0) this.taps--;
    this.grabEdge = false;
    this.shearEdge = false;
    this.danceEdge = false;
    this.jumpEdge = false;
    this.bleatEdge = false;
    this.fireEdge = false;
    return r;
  }

  reset(): void {
    this.moveX = 0;
    this.moveY = 0;
    this.runToggle = false;
    this.grazeToggle = false;
    this.aimToggle = false;
    this.mouseAim = false;
    this.quickAim = false;
    this.quickHeld = false;
    this.jumpEdge = false;
    this.danceEdge = false;
    this.grabEdge = false;
    this.shearEdge = false;
    this.bleatEdge = false;
    this.fireEdge = false;
    this.lookDX = 0;
    this.lookDY = 0;
    this.zoomD = 0;
    this.joyId = null;
    this.fireId = null;
    this.looks.clear();
    this.mouse = null;
    this.joyBase.style.display = 'none';
  }

  /** Vero da quando si guarda soltanto (eliminati, finale), falso quando si torna a giocare. */
  watch(on: boolean): void {
    this.watching = on;
    this.mouse = null;
    document.body.classList.toggle('watching', on);
    if (on) this.releasePointerLock();
  }

  releasePointerLock(): void {
    if (!document.pointerLockElement) return;
    this.letGo = true;
    document.exitPointerLock();
  }
}
