import type { Config } from '../config';

type Lens = Config['render']['lens'];

/**
 * Quanto è sfocato ciò che sta a `z` metri con il fuoco a `focus`: da -1 (vicinissimo) a 1 (lontanissimo),
 * 0 dov'è nitido. La zona nitida si allarga con la distanza del fuoco, come in una lente vera.
 * La stessa formula sta nello shader (`blurOf`).
 */
export function blurAt(z: number, focus: number, lens: Lens): number {
  const far = (1 - focus / z - lens.farStart) / (1 - lens.farStart);
  if (far > 0) return Math.min(1, far);
  const near = (focus / z - lens.nearStart) / (lens.nearFull - lens.nearStart);
  return near > 0 ? -Math.min(1, near) * lens.near : 0;
}

export const BLUR_OF = /* glsl */ `
uniform highp sampler2D tDepth;
uniform vec2 clip;
uniform float focus;
uniform vec2 farRange;
uniform vec3 nearRange;
/** Distanza dalla telecamera (m), lungo lo sguardo. */
float depthAt(vec2 uv) {
  return clip.x * clip.y / (clip.y - textureLod(tDepth, uv, 0.0).r * (clip.y - clip.x));
}
float blurOf(vec2 uv) {
  float z = depthAt(uv);
  float f = clamp((1.0 - focus / z - farRange.x) / farRange.y, 0.0, 1.0);
  float n = clamp((focus / z - nearRange.x) / nearRange.y, 0.0, 1.0) * nearRange.z;
  return f - n;
}`;

/** Dimezza l'immagine. Chi è nitido pesa poco, così il suo colore non sbava sullo sfondo sfocato. */
export const HALVE = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D tScene;
uniform vec2 texel;
${BLUR_OF}
void main() {
  vec3 sum = vec3(0.0);
  float blur = 0.0;
  float total = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 uv = vUv + (vec2(i & 1, i >> 1) - 0.5) * texel;
    float b = blurOf(uv);
    float w = abs(b) + 0.002;
    sum += texture(tScene, uv).rgb * w;
    blur += b * w;
    total += w;
  }
  color = vec4(sum / total, blur / total * 0.5 + 0.5);
}`;

/** Ogni punto raccoglie i vicini abbastanza sfocati da arrivare fin lì, disposti a spirale in un cerchio. */
export const SPREAD = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D tHalf;
/** Raggio massimo della sfocatura, in parti dell'immagine, e la sua lunghezza in pixel dimezzati. */
uniform vec2 radius;
uniform float reach;
const int TAPS = 18;
void main() {
  vec4 mid = texture(tHalf, vUv);
  float own = mid.a * 2.0 - 1.0;
  // Si sommano i quadrati: le luci restano accese come in una foto, invece di spegnersi nella media.
  vec3 sum = mid.rgb * mid.rgb;
  float total = 1.0;
  float over = 0.0;
  for (int i = 0; i < TAPS; i++) {
    float r = sqrt((float(i) + 0.5) / float(TAPS));
    float a = float(i) * 2.39996;
    vec4 s = texture(tHalf, vUv + vec2(cos(a), sin(a)) * r * radius);
    float b = s.a * 2.0 - 1.0;
    // Lo sfondo non copre ciò che gli sta davanti; un oggetto vicino e sfocato invece sì.
    float size = b < 0.0 ? -b : min(b, max(own, 0.0));
    float w = clamp((size - r) * reach + 1.0, 0.0, 1.0) * step(0.01, size);
    sum += s.rgb * s.rgb * w;
    total += w;
    if (b < 0.0) over += w;
  }
  color = vec4(sqrt(sum / total), clamp(over / float(TAPS) * 2.0, 0.0, 1.0));
}`;
