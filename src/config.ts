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
  /** Preso in braccio, quante volte al secondo si dimena per scappare. */
  struggle: number;
}

export type ProfileName = 'cautious' | 'aggressive' | 'paranoid' | 'investigator' | 'mimic';

/**
 * Carattere di un bot, lo stesso per tutta la partita. Cambia cosa decide, mai quanto è bravo:
 * mira, vista e riflessi dipendono solo dal livello di difficoltà.
 */
export interface BotProfile {
  /** Da 0 (prudente) a 1 (temerario). */
  boldness: number;
  /** Moltiplica il sospetto necessario per sparare. */
  threshold: number;
  /** Quanto dev'essere sicuro per sparare, da 0 a 1, se non ha visto la pistola. */
  confidence: number;
  /** Quanto la quiete lo spinge ad agire: 0 = per niente. */
  restless: number;
  /** Moltiplica la pausa tra due ingaggi. */
  cooldown: number;
  /** Moltiplica la velocità con cui dimentica i sospetti. */
  forget: number;
  /** Aggiunti ai pesi di `shotPlan` quando sente uno sparo altrui. */
  blend: number;
  investigate: number;
  chase: number;
  /** Quanto vale la pena seguire un sospettato: moltiplica `hunt.stalkFrom`, più basso = parte prima. */
  stalkFrom: number;
  /** Quanto si ferma a guardarsi intorno dove è avvenuto uno sparo (moltiplica `scanTime`). */
  scan: number;
  /** Moltiplica gli errori che tradiscono: fissare, allontanarsi, camminare dritto, reagire male. */
  slips: number;
  /** Spara solo nella confusione di uno spavento, salvo certezze. */
  waitForPanic: boolean;
  /** Per quanto torna nel gregge dopo aver sparato (s). */
  hide: number;
  /** Quanto pesa il rischio di farsi scoprire prima di sparare: 0 = per niente. */
  caution: number;
  /** Sospetto al secondo verso una pecora scelta a caso, senza alcun indizio. */
  paranoia: number;
  /** Voglia di prendere in braccio un sospettato a un passo e lanciarlo lontano dal gregge (probabilità al secondo). */
  grab: number;
  /** Voglia di tosare un sospettato a un passo per vedere se sotto ha gli occhiali (probabilità al secondo). */
  shear: number;
  /** Quanto dev'essere probabile, da 0 a 1, che una pecora sia quella persa di vista per trattarla come tale. */
  recognize: number;
  /**
   * Cosa fa quando perde di vista un sospettato. `wait`: aspetta che si tradisca di nuovo. `rush`: corre subito dov'era.
   * `guess`: dopo un po' si convince che sia una delle possibili. `verify`: va a controllarle una per una.
   * `vanish`: non lo cerca, e se si sente osservato approfitta del gregge per sparire anche lui.
   */
  onLost: 'wait' | 'rush' | 'guess' | 'verify' | 'vanish';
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
    separationRadius: 1.7,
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
  /** Prendere in braccio una pecora vicina e lanciarla (`src/sim/carry.ts`). Si tiene finché non si divincola. */
  carry: {
    /** Fin dove arriva la presa, e quanto di lato rispetto a dove si guarda (m, rad). */
    reach: 1.9,
    facing: 1.3,
    /** Quanto ci mette ad alzarla (s), a che altezza e quanto davanti a sé la tiene (m). */
    liftTime: 0.35,
    /** LANCIA premuto mentre la alza vale appena l'ha alzata, ma solo da qui in poi (0..1): prima è un doppio tocco su PRENDI. */
    queueFrom: 0.7,
    height: 1.2,
    ahead: 0.45,
    /** Chi porta una pecora cammina piano (rispetto al passo). */
    walkFactor: 0.6,
    /** Da fermo si volta verso il punto guardato oltre questo scarto (rad). */
    turnFrom: 0.25,
    /** Pausa dopo un lancio (s). */
    cooldown: 2,
    /** Quanto lontano la lancia guardando in basso e in alto (m). */
    throwMin: 4,
    throwMax: 20,
    flightBase: 0.55,
    flightPerMeter: 0.04,
    /** Gobba del volo e altezza degli oggetti che scavalca (m). */
    arc: 1.9,
    clears: 1.9,
    /** Rotola dopo l'atterraggio (s, m/s). */
    tumbleTime: 0.6,
    tumbleSpeed: 1.8,
    /** Chi è in braccio bela spesso, agente o no (probabilità al secondo). */
    bleatPerSecond: 0.45,
    /** I bot tengono un sospettato per poco, e lo prendono solo se pesa almeno questa parte della soglia. */
    botHoldMin: 1.2,
    botHoldMax: 2.8,
    botSuspect: 0.4,
    /** Ogni tocco di chi è in braccio lo avvicina alla libertà; se smette, perde terreno (parte al secondo). */
    escapeTaps: 20,
    escapeDecay: 0.06,
    /** Tocchi più fitti di così non contano (s). */
    escapeTapEvery: 0.08,
  },
  /** Tosare una pecora vicina: sotto la lana si vedono gli occhiali di un agente (`src/sim/shear.ts`). */
  shear: {
    /** Quanto ci vuole, sempre fermi, e per quanto resta nuda (s). */
    time: 3,
    bareTime: 30,
    /** La lana rispunta in questi ultimi istanti (s): fino ad allora si vedono gli occhiali. */
    regrow: 1.5,
    /** Se si allontana più di così la tosatura si interrompe (m). */
    breakAt: 2.6,
    /** All'inizio muoversi non la interrompe: il dito può essere ancora sul joystick (s). */
    grace: 0.5,
    /** Smettendo a metà la lana già tolta ricresce piano (parte al secondo). */
    decay: 0.1,
    /** Se ne accorge chi vede arrivare chi tosa: fin dove arriva la coda dell'occhio, da una parte e dall'altra (rad). */
    sight: 1.75,
    /** Una pecora vera che se ne accorge scappa solo a volte, dopo un attimo e per poco: così chi scappa non è per forza un agente (s). */
    boltChance: 0.6,
    boltMin: 0.3,
    boltMax: 1,
    boltTime: 2,
    boltSpeed: 4.4,
    /** Il rumore si sente fin qui, e qualche pecora alza la testa a guardare (m, probabilità, s). */
    hear: 14,
    lookChance: 0.35,
    lookMin: 1,
    lookMax: 2.4,
    /** Gli occhiali si vedono solo dalla parte del muso (rad). */
    face: 1.9,
    /** I bot tosano solo chi pesa almeno questa parte della soglia, e di fronte ci provano di rado. */
    botSuspect: 0.35,
    botFront: 0.2,
    /** In quanto un bot che se ne accorge comincia a scappare, rispetto ai suoi riflessi. */
    botReact: 0.7,
  },
  /** Fuori dal recinto: chi ci finisce lanciato lo prendono i lupi (`src/sim/carry.ts`, `src/render/wolves.ts`). */
  wolves: {
    /** Quanto si deve essere vicini al recinto per scavalcarlo con un lancio (m). Umberto: «non riesco a lanciarle fuori». */
    reach: 12,
    /** Quanto oltre il recinto atterra (m): prima degli alberi e delle colline. */
    outMin: 1.8,
    outMax: 4,
    /** Dall'atterraggio al morso (s). */
    bite: 1.8,
    /** I bot buttano ai lupi solo chi pesa almeno questa parte della soglia, e ce lo portano se il recinto è vicino (m, s). Lanciano da `botReach`, più vicino di chi gioca. */
    botSuspect: 0.6,
    botReach: 4.5,
    /** Un bot la tiene almeno tanto così prima di buttarla di là (s). */
    botHoldMin: 2,
    botWalk: 7,
    /** Quanto più volentieri un bot prende in braccio un sospettato quando il recinto è vicino. */
    botEager: 12,
    botHold: 9,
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
    /** Con almeno `crowdCount` pecore così vicine (m) è nella calca: più ci resta e più è probabile che se ne vada, sicuro dopo `crowdPatience` (s). */
    crowdRadius: 2.5,
    crowdCount: 3,
    crowdPatience: 12,
    /** Uscendo dalla calca cerca un posto con la vicina più prossima tra queste distanze (m): largo, ma non isolato. */
    roomMin: 2.2,
    roomMax: 4.2,
    drinkChance: 0.22,
    drinkRange: 16,
    drinkMin: 4,
    drinkMax: 9,
    /** Andando a bere si ferma a brucare ogni tanto: una lunga camminata senza soste darebbe nell'occhio (s). */
    drinkLeg: 8,
    drinkRestMin: 1,
    drinkRestMax: 2,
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
    /** Chi è vicino allo spavento reagisce da sé, con questo ritardo (s). */
    reactionMin: 0.2,
    reactionMax: 0.9,
    /** Entro questa distanza dallo spavento si reagisce da sé (m); le altre imitano le vicine. */
    directRadius: 7,
    /** Quante almeno reagiscono da sé: uno sparo da fuori dal recinto è lontano da tutte. */
    directMin: 4,
    /** Il tuono non ha un punto: parte da poche pecore a caso. */
    thunderDirect: 0.12,
    /** Imita chi corre entro questa distanza (m) e sopra questa velocità (m/s), con questo ritardo (s). */
    copyRadius: 5,
    copySpeed: 1.6,
    copyMin: 0.15,
    copyMax: 0.6,
    /** Di quanto la direzione copiata può scostarsi dalla fuga giusta (rad). */
    copyTurn: 1.2,
    /** Ha sentito il rumore ma non vede correre nessuno: dopo questo tempo scappa lo stesso (s). */
    aloneMin: 2.2,
    aloneMax: 2.7,
    /** Chi è stato raggiunto tardi corre comunque almeno così (s). */
    minRun: 2,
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
    /** Fulmine o masso: ogni pecora corre via dal punto colpito fino a una distanza sua, tra queste due (m). */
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
    /** Più della diagonale del pascolo (69 m): chi è nel mirino si prende da qualunque distanza. */
    range: 80,
    hitRadius: 0.7,
    fireCooldown: 0.4,
    aimWalkFactor: 0.6,
  },
  /** A tempo scaduto fulmini, o massi dal vulcano: colpiscono le pecore vere, mai gli agenti. */
  storm: {
    /** Quante partite finiscono con il vulcano invece che con i fulmini. */
    volcanoChance: 0.5,
    /** Quanto vola un masso, dal cratere al gregge (s). */
    flight: 2.4,
    /** Dall'avviso alla prima ondata (s). */
    warning: 3,
    /** Pecore vere abbattute a ogni ondata. */
    perWave: 5,
    waveEvery: 8,
    /** Ogni ondata cade in un punto del gregge: i bersagli si pescano tra le pecore vere più vicine, tante così. */
    pool: 10,
    /** Pausa tra due fulmini o due massi della stessa ondata (s): mai più di 3 lampi al secondo. */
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
    /** Chi ha la pistola in vista si nota anche più lontano, se niente lo copre (m). */
    gunViewRange: 70,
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
    /** Cinque caratteri, uno per bot: si distribuiscono a caso all'inizio di ogni partita. */
    profiles: {
      /** Accumula indizi, li ricorda a lungo e spara di rado. */
      cautious: {
        boldness: 0.15, threshold: 1.5, confidence: 0.88, restless: 0.3, cooldown: 2, forget: 0.4,
        blend: 0.3, investigate: 0, chase: -0.5, stalkFrom: 1.6, scan: 1, slips: 0.7, waitForPanic: false, hide: 6, caution: 1.1, paranoia: 0, grab: 0, shear: 0.4,
        recognize: 0.7, onLost: 'wait',
      },
      /** Cerca le occasioni: segue presto i sospettati e corre verso gli spari. */
      aggressive: {
        boldness: 0.95, threshold: 0.85, confidence: 0.45, restless: 1.3, cooldown: 0.6, forget: 1,
        blend: -0.3, investigate: -0.3, chase: 0.5, stalkFrom: 0.7, scan: 0.7, slips: 1.2, waitForPanic: false, hide: 1.5, caution: 0.3, paranoia: 0, grab: 0.12, shear: 0.5,
        recognize: 0.45, onLost: 'rush',
      },
      /** Si fissa su pecore qualunque e finisce per colpire innocenti. */
      paranoid: {
        boldness: 0.5, threshold: 0.95, confidence: 0.3, restless: 1, cooldown: 1, forget: 0.7,
        blend: 0.1, investigate: 0, chase: 0, stalkFrom: 1, scan: 1, slips: 1.3, waitForPanic: false, hide: 4, caution: 0.6, paranoia: 1.5, grab: 0.08, shear: 1.2,
        recognize: 0.5, onLost: 'guess',
      },
      /** Va dove si è sparato, si ferma e osserva a lungo. */
      investigator: {
        boldness: 0.6, threshold: 1.1, confidence: 0.75, restless: 0.8, cooldown: 1.1, forget: 0.6,
        blend: -0.4, investigate: 0.6, chase: -0.3, stalkFrom: 0.6, scan: 3, slips: 1, waitForPanic: false, hide: 3, caution: 0.8, paranoia: 0, grab: 0.08, shear: 1.6,
        recognize: 0.6, onLost: 'verify',
      },
      /** Fa la pecora: pochi errori, non insegue nessuno e spara solo nella confusione. */
      mimic: {
        boldness: 0.25, threshold: 1.1, confidence: 0.6, restless: 0.5, cooldown: 1.2, forget: 1,
        blend: 0.9, investigate: -0.3, chase: -0.6, stalkFrom: 3, scan: 1, slips: 0.15, waitForPanic: true, hide: 8, caution: 1.3, paranoia: 0, grab: 0, shear: 0.6,
        recognize: 0.55, onLost: 'vanish',
      },
    } as Record<ProfileName, BotProfile>,
    /** Il paranoico cambia fissazione dopo un tempo tra questi due (s). */
    obsession: { min: 15, max: 30 },
    /** Quando un comportamento è giustificato da ciò che succede intorno (`src/sim/context.ts`). */
    context: {
      /** Sola perché il gregge si è spostato: se è rimasta entro questa distanza, per questo tempo non è sospetta (m, s). */
      leftBehindDist: 3,
      leftBehindTime: 12,
      /** Sola, ma sta già tornando: quanto resta sospetta, e quanto deve puntare verso le altre (coseno). */
      returning: 0.15,
      towards: 0.6,
      /** Corre, ma entro questa distanza corrono almeno altre due (m). */
      crowdDist: 9,
      crowdRunning: 2,
      /** Contro il recinto scappare storto conta meno. */
      fenceDist: 2,
      fence: 0.3,
      /** Dopo uno sparo, per questo tempo fissare qualcuno conta meno (s). */
      alertTime: 6,
      alert: 0.3,
    },
    /** Quanto ci si può fidare di ciò che si vede. */
    reliability: {
      /** Quanto si perde al limite della vista, di lato, con altre pecore in mezzo e mentre si bruca. */
      far: 0.6,
      side: 0.65,
      sideDeg: 60,
      covered: 0.6,
      grazing: 0.5,
      /** Compensa i dubbi qui sopra e i contesti che giustificano: alza il ritmo di tutta la partita. */
      gain: 4.5,
    },
    /** Memoria: un comportamento che si ripete pesa di più, uno che dura a lungo aggiunge sempre meno. */
    recall: {
      /** Dopo questa pausa è un nuovo episodio (s). */
      newEpisode: 6,
      repeat: 0.35,
      /** Restare fermi a più spaventi di fila: la prima volta può capitare, la terza no. */
      repeatLate: 1.2,
      repeatMax: 3,
      saturate: 45,
    },
    /** Seguire con gli occhi una pecora in mezzo ad altre uguali: ogni tanto se ne perde il conto. */
    tracking: {
      /** È in mezzo alle altre se ne ha almeno tante entro questa distanza (m). */
      crowd: 2,
      mingle: 3,
      /** Probabilità al secondo di non sapere più quale sia, se la vede malissimo. */
      mixPerSecond: 0.05,
      /** Se la sta seguendo apposta sbaglia di meno. */
      watched: 0.3,
    },
    /** Ricordo dei sospettati persi di vista (`src/bots/sheepIdentityMemory.ts`). */
    identity: {
      /** Un'occhiata altrove più corta di così non fa perdere il filo (s). */
      blink: 1,
      /** Sotto questo sospetto non vale la pena ricordarsene, e quanti se ne ricordano al massimo. */
      worth: 5,
      most: 8,
      /** La cerca un po' più avanti, nella direzione in cui andava (s di cammino). */
      lead: 1.5,
      /** Quanto può essersi spostata: appena persa, se l'ha coperta qualcosa, e per ogni secondo, a gregge calmo o in fuga (m², misurati in partita). */
      spread: 0.3,
      hidden: 1,
      drift: 0.55,
      driftFright: 8,
      /** Le altre viste da poco entro questa distanza possono essere scambiate per lei (s, m). */
      rivalMemory: 6,
      reach: 20,
      /** Dopo tanto il ricordo di com'era vale la metà; dopo `giveUp` non ci pensa più (s). */
      fade: 45,
      giveUp: 90,
      /** Una ricomparsa troppo lontana per essere lei. */
      fitMin: 0.02,
      /** Dove dovrebbe essere non c'è: è più probabile che sia una di quelle già ricomparse. */
      emptyPlace: 0.25,
      /** Può sempre essere una che non aveva notato: la sicurezza non è mai piena. */
      stranger: 0.08,
      /** Un candidato che dà questo sospetto raddoppia le probabilità; di più se è lo stesso vizio di prima. */
      evidence: 12,
      sameHabit: 2,
      evidenceMax: 30,
      /** Un candidato che scappa come si deve. */
      trust: 0.7,
      /** Nuovi indizi per tanto sospetto tolgono il dubbio su chi sia. */
      proof: 25,
      /** Chi tira a indovinare lo fa dopo questo tempo, tra chi ha almeno questa parte delle probabilità della migliore (s). */
      guessAfter: 6,
      guessMin: 0.6,
      /** Persa anche quella, non ci riprova se era già poco sicuro. */
      guessAgain: 0.5,
      /** Fino a quando va a cercare un sospettato perso: di più chi verifica (s). */
      search: 20,
      verify: 45,
      /** Chi non ama muoversi ci va solo se pensa di riconoscerlo. */
      sureEnough: 0.5,
      /** Guardato da qualcuno per tanto, chi sa sparire si infila nel gregge per un po', non di continuo (s). */
      stared: 1.5,
      vanish: 5,
      vanishEvery: 15,
    },
    /** Correggersi: chi si comporta bene in uno spavento, o visto da vicino, torna meno sospetto. */
    amends: { panic: 0.88, closeLook: 0.75 },
    /** Chi spara più volte dalla stessa zona si fa trovare. */
    source: {
      /** Per quanto ricorda da dove si è sparato, e quanto vicini devono essere due spari per dire «ancora lui» (s, m). */
      remember: 60,
      sameSpot: 10,
      /** Ogni sparo in più dalla stessa zona invoglia ad andarci, anche i prudenti. */
      pull: 0.6,
      pullMax: 3,
      /** Sparo lontano dal gregge: chi l'ha fatto è quasi allo scoperto (m). */
      awayFromFlock: 14,
      away: 0.4,
      /** Chi è entro questa distanza dal punto è un possibile tiratore, per questo tempo (m, s). */
      nearDist: 6,
      nearTime: 14,
      /** Va giudicato da almeno così vicino (m). */
      judgeDist: 26,
      approachTime: 14,
    },
    /** Rischio di sparare adesso: chi guarda, chi c'è sulla traiettoria, quanta confusione c'è. */
    risk: {
      /** Una pecora entro questa distanza che guarda verso il bot può scoprirlo; se è sospetta pesa di più. */
      eyesDist: 15,
      eyesDeg: 40,
      eye: 0.07,
      suspectEye: 0.25,
      /** Senza nessuno accanto non può confondersi dopo il colpo. */
      alone: 0.25,
      aloneDist: 4,
      /** Pecore a meno di così dalla traiettoria, anche dietro al bersaglio (m): quanto pesa ognuna. */
      laneWidth: 1,
      laneBehind: 8,
      lane: 0.15,
      /** Nella confusione di uno spavento nessuno bada a uno sparo (s). */
      chaos: 0.5,
      chaosTime: 6,
      /** Con la pistola del bersaglio in vista non c'è tempo da perdere. */
      certain: 0.4,
      /** Rischio accettato: oltre questo cambia posto o aspetta. */
      accept: 0.2,
      /** Aspettando un momento migliore il rischio pesa sempre meno, fino a zero (s): prima o poi spara. */
      patience: 12,
      /** Con la pistola non ancora puntata, sopra questo rischio rinuncia. */
      abort: 0.75,
      abortPause: 3,
      /** Cambia posto: quanto lontano, per quanto tempo al massimo, quanti punti valuta. */
      moveDist: 6,
      moveTime: 6,
      spots: 8,
      /** Quanto conta il caso nella scelta tra più sospettati. */
      whim: 0.35,
    },
    /** Sicurezza prima di sparare: quanto valgono le prove, quanto erano chiare e di quanti tipi. */
    confidence: {
      /** Sicurezza con le prove appena sufficienti, poche e viste male. */
      base: 0.25,
      clarity: 0.35,
      variety: 0.3,
      /** Sospetto oltre la soglia. */
      excess: 0.4,
      /** Da quanto sospetto in su un tipo di indizio conta come prova a sé. */
      cueCounts: 3,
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
    /**
     * Come tiene d'occhio un sospettato: resta nel gregge e gli lancia occhiate, si avvicina al riparo delle altre
     * o esce allo scoperto (`src/bots/watchPlan.ts`). Isolarsi per andare a vedere lo tradisce.
     */
    watch: {
      stay: 0.75,
      /** Quanto conta il carattere che ama mimetizzarsi (`profiles.blend`). */
      blend: 0.3,
      cover: 0.5,
      gain: 0.5,
      /** Avvicinarsi di tanto vale il massimo; meno di `gainMin` non vale il viaggio (m). */
      gainFull: 10,
      gainMin: 3,
      open: 0.05,
      bold: 0.5,
      evidence: 0.45,
      restless: 0.3,
      noise: 0.6,
      /** Tolto a ciò che ha appena fatto. */
      again: 0.25,
      /** Fino a questa distanza dal gregge non è isolato; oltre, ogni metro è un rischio (m). */
      safeGap: 4,
      perMeter: 0.06,
      watched: 0.15,
      /** Un'altra pecora sola è già lì attorno: in due si noterebbero subito. Entro quanto dal sospettato (m). */
      taken: 0.35,
      takenDist: 14,
      riskBase: 0.7,
      /** Nella confusione di uno spavento esporsi costa meno. */
      chaos: 0.6,
      /** Quanto si allontana al massimo dal gregge: arrivato lì si ferma e guarda da dov'è (m). */
      nerve: 4.5,
      nerveBold: 5,
      /** Uscendo cammina a tratti e si ferma a brucare, come una pecora che vaga (s). */
      legMin: 3,
      legMax: 6,
      grazeMin: 2,
      grazeMax: 4,
      /** Occhiate: più corte di `cues.stareTime`, o sembrerebbe fissare (s). */
      glanceMin: 0.8,
      glanceMax: 2,
      glanceEvery: 5,
      /** Restando nel gregge ci ripensa dopo questo tempo (s). */
      stayMin: 5,
      stayMax: 12,
      /** Accanto alla pecora scelta come riparo (m). */
      besideDist: 1.9,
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
      patience: 2,
      nearDist: 2.5,
      /** Una pecora fa compagnia solo se ne ha un'altra entro questa distanza: chi è solo non è un gregge (m). */
      groupDist: 5,
      /** Per quanto ricorda dov'era il gregge, se non lo vede (s). */
      remember: 60,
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
      /** Portare in braccio una pecora: solo gli agenti. Un lancio svelto si può perdonare, tenerla a lungo no. */
      carrying: 30,
      /** Tosare una pecora: solo gli agenti, e ci vuole tempo. */
      shearing: 30,
      /** Trovarsi dove si è appena sparato: si divide tra tutte le pecore che erano lì. */
      nearShot: 45,
      isolation: 3,
      isolationDist: 6,
      /** Dopo tanto tempo (s) da sola una pecora diventa molto sospetta. */
      isolationLongTime: 5,
      /** Dopo uno spavento il gregge è sparso: prima di questo tempo stare soli non conta (s). */
      isolationAfterPanic: 8,
      /** Con due pecore, o il recinto, entro questa distanza chi è fermo non può scappare (m). */
      hemmedDist: 1.5,
      isolationLong: 11,
      /** Chi beve si allontana per un buon motivo: per questo tempo stare soli all'abbeveratoio non conta (s). */
      drinkGrace: 12,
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
        stareChance: 0.5, wanderOffChance: 0.12, straightWalkChance: 0.4,
        threshold: 75, fireRange: 18, aimErrorDeg: 5,
        decisionDelay: 1.6, perception: 0.6, waitForPanic: false, cooldown: 8,
        warmupMin: 35, warmupMax: 80, isolationWeight: 2.2, struggle: 3.4,
      },
      medium: {
        reactMin: 0.5, reactMax: 1.4,
        ignoreChance: 0.07, wrongReactChance: 0.1,
        stareChance: 0.3, wanderOffChance: 0.08, straightWalkChance: 0.2,
        threshold: 55, fireRange: 22, aimErrorDeg: 2.5,
        decisionDelay: 1.0, perception: 0.85, waitForPanic: false, cooldown: 10,
        warmupMin: 40, warmupMax: 90, isolationWeight: 1.2, struggle: 4.6,
      },
      hard: {
        reactMin: 0.25, reactMax: 0.95,
        ignoreChance: 0.03, wrongReactChance: 0.04,
        stareChance: 0.12, wanderOffChance: 0.05, straightWalkChance: 0.07,
        threshold: 45, fireRange: 28, aimErrorDeg: 1.2,
        decisionDelay: 0.6, perception: 1.1, waitForPanic: true, cooldown: 4,
        warmupMin: 10, warmupMax: 20, isolationWeight: 1, struggle: 5.8,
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
    /** Profondità di campo. Le soglie sono rapporti tra la distanza a fuoco e quella di ciò che si guarda. */
    lens: {
      /** Raggio della sfocatura massima, in parti dell'altezza dell'immagine. */
      size: 0.005,
      /**
       * Lo sfondo comincia a sfocare quando il fuoco è a meno di (1 - farStart) della sua distanza: con la telecamera
       * alle spalle, da circa 60 m. Il pascolo resta nitido da un capo all'altro, o il gregge lontano non si distingue.
       */
      farStart: 0.91,
      /** Ciò che è davanti comincia a sfocare quando il fuoco è `nearStart` volte più lontano, e a `nearFull` è al massimo. */
      nearStart: 2.2,
      nearFull: 6,
      /** Sfocatura massima di ciò che è davanti, rispetto allo sfondo. */
      near: 1,
      /** Velocità con cui il fuoco si sposta (1/s). */
      speed: 7,
    },
    /** Effetti di ripresa (`cinema.ts`). */
    cinema: {
      /** Esposizione della curva ACES. */
      exposure: 0.86,
      /** Quanto scurisce l'occlusione nelle fessure e fin dove cerca (m). */
      occlusion: 0.55,
      occlusionReach: 0.55,
      /** Bagliore di ciò che è molto luminoso: soglia (0..1) e forza. */
      bloomFrom: 0.94,
      bloom: 0.5,
      /** Otturatore: quanto del movimento della telecamera resta impresso, riferito a 60 fotogrammi al secondo. */
      shutter: 0.55,
      /** Scia più lunga, in parti dell'altezza dell'immagine, e quanto ne resta mentre si mira. */
      smear: 0.028,
      smearAiming: 0.3,
      /** Foschia bassa: densità a terra (1/m) e altezza a cui si dirada (m). */
      mist: 0.0022,
      mistHeight: 1.5,
      /** Forza dei raggi di sole nella foschia. */
      shafts: 0.25,
      /** Da qui in poi (m) l'aria si vede: le cose lontane prendono il colore del cielo. */
      hazeFrom: 45,
      haze: 0.0022,
      vignette: 0.06,
      grain: 0,
    },
  },
};

export type Config = typeof CONFIG;

export function cloneConfig(): Config {
  return JSON.parse(JSON.stringify(CONFIG)) as Config;
}
