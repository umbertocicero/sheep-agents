// Tutti i parametri di bilanciamento in un unico punto.
export type Difficulty = 'easy' | 'medium' | 'hard';

export interface BotDifficulty {
  /** Ritardo con cui il bot imita una reazione di panico (s). */
  reactMin: number;
  reactMax: number;
  /** Probabilità di ignorare un evento di panico. */
  ignoreChance: number;
  /** Probabilità di reagire nel modo sbagliato. */
  wrongReactChance: number;
  /** Probabilità (ogni ~3 s) di fissare il sospettato principale. */
  stareChance: number;
  /** Probabilità che una camminata si allontani dal gregge. */
  wanderOffChance: number;
  /** Probabilità che una camminata sia lunga e rettilinea (innaturale). */
  straightWalkChance: number;
  /** Soglia di sospetto oltre cui il bot spara. */
  threshold: number;
  fireRange: number;
  aimErrorDeg: number;
  /** Tempo di "decisione" prima di iniziare a mirare (s). */
  decisionDelay: number;
  /** Moltiplicatore della capacità di notare indizi. */
  perception: number;
  /** Se vero, preferisce sparare durante il panico. */
  waitForPanic: boolean;
  /** Pausa minima tra due ingaggi (s). */
  cooldown: number;
  /** Prima di questo tempo il bot non spara: ognuno ha il suo, così la partita si scalda piano (s). */
  warmupMin: number;
  warmupMax: number;
  /** Quanto pesa vedere qualcuno solo, lontano dal gregge. */
  isolationWeight: number;
}

export const CONFIG = {
  sim: {
    tickRate: 30,
    matchDuration: 240,
  },
  world: {
    halfWidth: 28,
    halfDepth: 20,
    /** Quanto avanti pecore e bot guardano per aggirare un ostacolo (m). */
    avoidLook: 3,
  },
  flock: {
    total: 50,
    botAgents: 5,
    radius: 0.55,
    walkSpeed: 1.2,
    trotSpeed: 2.5,
    runSpeed: 4.8,
    accel: 4,
    panicAccel: 12,
    turnRate: 4.5,
    standTurnRate: 1.6,
    headTurnRate: 5,
    headYawLimit: 1.9,
    neighborRadius: 12,
    separationRadius: 1.4,
    separationWeight: 1.2,
    alignmentWeight: 0.35,
    isolationDistance: 5.5,
    collisionIterations: 4,
    velocityBlend: 0.8,
    stuckSpeed: 0.4,
    stuckTime: 0.7,
    wiggleTime: 0.6,
    wiggleStrength: 1.0,
  },
  /** Cane da pastore: gira attorno al gregge e abbaia. Un colpo lo abbatte, e da lì nessuno abbaia più. */
  dog: {
    radius: 0.42,
    speed: 3,
    accel: 9,
    /** Distanza dal bordo del gregge (m). */
    ring: 2.5,
    /** Entro quanto gira al largo da una pecora (m). */
    keepAway: 1.9,
    /** A che velocità massima lo spostano le pecore (m/s). */
    shoveSpeed: 6,
    /** Con tante pecore così vicine (m) scappa a questa velocità. */
    crowd: 4,
    crowdRange: 2.6,
    runSpeed: 5.4,
    /** Quanto gira in fretta su sé stesso, da fermo e in movimento, e quanto in fretta ci arriva (rad/s, rad/s²). */
    standTurn: 2.4,
    runTurn: 6.5,
    turnAccel: 28,
    /** Dopo l'abbaio raduna il gregge: gli corre attorno a questa distanza dalla pecora più vicina (m). */
    herdDistance: 1.7,
    herdSpeed: 4.4,
    /** Mentre raduna si lascia avvicinare di più prima di scappare (m). */
    herdCrowdRange: 1.4,
    /** Soste tra un tratto e l'altro (s). */
    restMin: 2,
    restMax: 6,
    /** Quante volte l'abbaio entra nel sorteggio degli spaventi: gli altri una sola. */
    barkWeight: 2,
  },
  jump: {
    airTime: 0.5,
    height: 0.8,
    rollTime: 0.5,
    /** Sopra questa velocità si atterra rotolando. */
    rollMinSpeed: 3,
    /** Velocità durante la rotolata, rispetto allo stacco. */
    rollSpeed: 0.85,
    /** Pausa minima dopo l'atterraggio (s). */
    cooldown: 0.3,
    /** Solo gli agenti saltano. I bot lo fanno in fuga quando sono già rivelati (probabilità al secondo). */
    botPerSecond: 0.5,
  },
  dance: {
    /** Durata del balletto (s): otto battute. */
    duration: 3.2,
  },
  behavior: {
    grazeMin: 3,
    grazeMax: 11,
    idleMin: 1.5,
    idleMax: 5,
    walkDistMin: 2,
    walkDistMax: 7,
    walkSpeedMin: 0.75,
    walkSpeedMax: 1.0,
    weightGraze: 0.45,
    weightIdle: 0.25,
    weightWalk: 0.3,
    bleatOnChange: 0.1,
    bleatPerSecond: 0.012,
    bleatDuration: 1.2,
    /** Chi cammina e non avanza per questo tempo si ferma (s). */
    giveUpTime: 1.5,
    drinkChance: 0.12,
    drinkRange: 16,
    drinkMin: 3,
    drinkMax: 7,
    lookMin: 0.8,
    lookMax: 2.6,
    lookRange: 1.2,
    walkLookRange: 0.45,
    turnAroundChance: 0.15,
    /** Anche le pecore normali a volte camminano in modo strano: rumore utile alla deduzione. */
    normalStraightWalkChance: 0.03,
    normalWanderOffChance: 0.03,
  },
  panic: {
    firstEventMin: 16,
    firstEventMax: 24,
    reactionMin: 0.2,
    reactionMax: 0.9,
    dumbFraction: 0.05,
    dumbDelayMin: 1.8,
    dumbDelayMax: 4,
    dumbIgnoreChance: 0.5,
    durationMin: 4,
    durationMax: 7,
    tailMax: 0.8,
    calmDuration: 3,
    headPitch: 0.15,
    shotZigMin: 0.5,
    shotZigMax: 1.2,
    shotSpread: 0.9,
    compactRadius: 14,
    barnHuddleRadius: 6,
    /** Fulmine: ogni pecora corre via dal punto colpito fino a una distanza sua, tra queste due (m). */
    boltMin: 11,
    boltMax: 18,
    /** Di quanto può deviare dalla linea retta (rad). */
    boltSpread: 0.3,
    minGapAfterAnyPanic: 8,
    /** Come arrivano gli spaventi casuali (vedi `director.ts`). */
    events: {
      /** Quanto spesso esce ogni schema: uno solo, due ravvicinati, due sovrapposti, falso allarme, falso allarme e poi vero. */
      weights: { single: 4, close: 2, overlap: 2.5, faint: 2.5, trap: 1.5 },
      /** Pausa tra uno schema e il successivo (s). */
      gapMin: 14,
      gapMax: 44,
      /** Ravvicinati: il secondo arriva quando il gregge si è appena calmato (s). */
      closeMin: 7.5,
      closeMax: 11,
      /** Sovrapposti: il secondo arriva in piena fuga (s). */
      overlapMin: 1.2,
      overlapMax: 3.5,
      /** Dopo un falso allarme, quello vero (s). */
      trapMin: 2.5,
      trapMax: 6,
      /** Falso allarme: quante pecore scattano, quante alzano solo la testa (le altre niente), e per quanto (s). */
      faintRun: 0.4,
      faintLook: 0.45,
      faintMin: 0.8,
      faintMax: 1.6,
      faintCalm: 1,
      /** Con uno spavento già in corso, quante pecore continuano a seguire il primo. */
      hold: 0.4,
      /** Uno sparo più vicino di così spaventa più di qualunque cosa stesse succedendo (m). */
      closeShot: 12,
      /** Dopo un falso allarme il gregge conta come calmo con tanto anticipo (s). */
      faintHeadStart: 6,
      /** Due spaventi entro questo tempo si mescolano, e per quanto dura la confusione (s). */
      mixedWithin: 7,
      mixedTime: 5,
    },
  },
  agent: {
    drawTime: 0.6,
    holsterTime: 0.25,
    revealAfterShot: 3,
    wrongTargetExtraReveal: 5,
    range: 35,
    hitRadius: 0.7,
    fireCooldown: 0.4,
    aimWalkFactor: 0.6,
  },
  /** Punti: ordinano la classifica finale. Vince comunque l'ultimo vivo. */
  score: {
    agent: 3,
    /** Tolti per ogni pecora vera colpita. */
    innocent: 1,
  },
  /** Fulmini a tempo scaduto: colpiscono le pecore vere, mai gli agenti. */
  storm: {
    /** Dall'avviso alla prima ondata (s). */
    warning: 3,
    /** Pecore vere abbattute a ogni ondata. */
    perWave: 5,
    waveEvery: 8,
    /** Ogni ondata cade in un punto del gregge: i bersagli si pescano tra le pecore vere più vicine, tante così. */
    pool: 10,
    /** Pausa tra due fulmini della stessa ondata (s): mai più di 3 lampi al secondo. */
    boltEvery: 0.4,
  },
  /** Colpi necessari per distruggere ogni oggetto. Al primo gli alberi perdono la cima. */
  breaking: {
    bale: 2,
    wood: 2,
    trailer: 3,
    tractor: 3,
    tree: 3,
    fence: 1,
  },
  bots: {
    viewRange: 30,
    fovDeg: 240,
    nearSenseRange: 3,
    senseInterval: 0.2,
    suspicionDecay: 0.012,
    /** Come notano una pistola in mano: chi bruca, è girato o ha pecore in mezzo non la vede. */
    gun: {
      fovDeg: 130,
      /** Quanto copre una pecora in mezzo, dal suo centro (m). */
      coverRadius: 0.4,
      noticeBase: 0.2,
      noticePerMeter: 0.04,
    },
    /** Dopo uno sparo altrui: pesi con cui ogni bot sceglie se mimetizzarsi, indagare o rincorrere. */
    shotPlan: {
      blend: 0.9,
      investigate: 0.6,
      investigateBold: 0.4,
      chaseBold: 0.6,
      chaseNear: 0.7,
      chaseSaw: 0.4,
      chaseLate: 0.2,
      noise: 0.6,
      /** Entro quanto uno sparo invoglia a rincorrere (m). */
      nearDist: 24,
      /** Errore nel capire da dove arriva, in parte della distanza. */
      hearingError: 0.08,
      chaseTime: 7,
      investigateTime: 26,
      /** Si ferma a questa distanza dal punto e si guarda intorno (m, s, rad). */
      arriveDist: 5,
      scanTime: 3,
      scanAngle: 0.9,
      /** Per quanto tiene lo sguardo da una parte (s): mai avanti e indietro di continuo. */
      scanHold: 1,
    },
    /** Se nessuno spara, i bot si fanno meno esigenti e vanno a cercare. */
    hunt: {
      /** Quiete dopo cui cresce la voglia di agire, e in quanto arriva al massimo (s). */
      quietStart: 12,
      quietRamp: 20,
      /** Di quanto scende al massimo la soglia di sospetto per sparare. */
      thresholdDrop: 0.45,
      /** Va a vedere da vicino chi supera questa parte della soglia. */
      stalkFrom: 0.3,
      /** Durante l'avvio i sospetti non superano questa parte della soglia: chi sbaglia subito non è già condannato. */
      warmupCap: 0.6,
      stalkEvery: 5,
      stalkTime: 30,
      /** Per quanto ricorda dov'era un sospettato che non vede più (s). */
      remember: 20,
      stalkDist: 8,
      /** Pistola in pugno e pecore in mezzo: per quanto aspetta un varco (s). */
      holdFire: 2.5,
    },
    /** Finite le pecore vere: perlustra il pascolo di corsa finché non trova un altro agente. */
    showdown: {
      /** Si avvicina a chi vede fino a questa distanza (m). */
      closeIn: 9,
      /** Dopo questo tempo sceglie comunque un altro punto da controllare (s). */
      patrolTime: 7,
    },
    /** Un bot rimasto solo torna nel gregge: da soli ci si fa notare. */
    rejoin: {
      aloneDist: 5,
      /** Attesa prima di accorgersene, in multipli del tempo di reazione massimo. */
      patience: 3,
      nearDist: 2.5,
    },
    cues: {
      /** Sotto questa velocità una pecora è ferma, sopra l'altra corre, sopra `walkingSpeed` cammina (m/s). */
      stillSpeed: 0.8,
      runningSpeed: 3.2,
      walkingSpeed: 0.5,
      lateReaction: 16,
      wrongPanic: 8,
      /** Correre verso lo sparo sopra questa velocità è strano (m/s). */
      towardShotSpeed: 3,
      calmRunning: 10,
      staring: 7,
      stareTime: 2.5,
      stareAngleDeg: 12,
      stareRange: 16,
      /** Salto: solo gli agenti lo fanno. Una rotolata intera vale quasi una condanna. */
      jumping: 60,
      /** Balletto: anche questo solo degli agenti. Guardarlo tutto vale una condanna. */
      dancing: 25,
      isolation: 3,
      isolationDist: 6,
      /** Dopo tanto tempo (s) da sola una pecora diventa molto sospetta. */
      isolationLongTime: 5,
      /** Dopo uno spavento il gregge è sparso: prima di questo tempo stare soli non conta (s). */
      isolationAfterPanic: 8,
      /** Con due pecore, o il recinto, entro questa distanza chi è fermo non può scappare (m). */
      hemmedDist: 1.5,
      isolationLong: 11,
      nonstopMove: 2.5,
      nonstopTime: 9,
      panicWindowStart: 1.3,
      panicWindowEnd: 4.0,
      calmAfterPanic: 9,
    },
    difficulty: {
      easy: {
        reactMin: 0.9, reactMax: 2.2,
        ignoreChance: 0.15, wrongReactChance: 0.2,
        stareChance: 0.5, wanderOffChance: 0.25, straightWalkChance: 0.4,
        threshold: 75, fireRange: 18, aimErrorDeg: 5,
        decisionDelay: 1.6, perception: 0.6, waitForPanic: false, cooldown: 8,
        warmupMin: 35, warmupMax: 80, isolationWeight: 2.2,
      },
      medium: {
        reactMin: 0.5, reactMax: 1.4,
        ignoreChance: 0.07, wrongReactChance: 0.1,
        stareChance: 0.3, wanderOffChance: 0.12, straightWalkChance: 0.2,
        threshold: 55, fireRange: 22, aimErrorDeg: 2.5,
        decisionDelay: 1.0, perception: 0.85, waitForPanic: false, cooldown: 10,
        warmupMin: 40, warmupMax: 105, isolationWeight: 1.2,
      },
      hard: {
        reactMin: 0.25, reactMax: 0.95,
        ignoreChance: 0.03, wrongReactChance: 0.04,
        stareChance: 0.12, wanderOffChance: 0.05, straightWalkChance: 0.07,
        threshold: 45, fireRange: 28, aimErrorDeg: 1.2,
        decisionDelay: 0.6, perception: 1.1, waitForPanic: true, cooldown: 4,
        warmupMin: 10, warmupMax: 20, isolationWeight: 1,
      },
    } as Record<Difficulty, BotDifficulty>,
  },
  camera: {
    distance: 5.5,
    minDistance: 2.5,
    maxDistance: 11,
    pitch: 0.38,
    minPitch: -0.25,
    maxPitch: 1.2,
    aimDistance: 3.4,
    aimShoulder: 1.0,
    lookSensitivity: 0.006,
    /** Per quanto la testa segue la telecamera dopo che si smette di muoverla (s). */
    headHold: 2,
  },
  /** Telecamera di chi guarda la partita dopo essere stato eliminato. */
  spectator: {
    /** Per quanto si resta sul proprio corpo a zampe all'aria (s). */
    bodyTime: 2.5,
    distance: 13,
    minDistance: 4,
    maxDistance: 24,
    pitch: 0.55,
    /** Spostamento con il joystick (m/s). */
    speed: 9,
  },
  render: {
    maxPixelRatio: 1.5,
    lowPixelRatio: 1,
  },
};

export type Config = typeof CONFIG;

export function cloneConfig(): Config {
  return JSON.parse(JSON.stringify(CONFIG)) as Config;
}
