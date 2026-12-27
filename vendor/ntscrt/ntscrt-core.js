// ../../../projects/ntscrt-web/src/shaders.ts
/**
* GLSL ES 3.00 sources for the analog chain plus the bloom pair.
*
* The signal stages run at the retro sample width; bloom runs at half the
* canvas and the CRT composite at native device pixels, so scanlines and the
* aperture mask stay sharp while highlights still glow.
*/
const VERT = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
const NOISE = `
float hash12(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
`;
const YIQ = `
vec3 rgb2yiq(vec3 c) {
  return vec3(
    dot(c, vec3(0.299, 0.587, 0.114)),
    dot(c, vec3(0.596, -0.274, -0.322)),
    dot(c, vec3(0.211, -0.523, 0.312))
  );
}

vec3 yiq2rgb(vec3 c) {
  return vec3(
    dot(c, vec3(1.0, 0.956, 0.621)),
    dot(c, vec3(1.0, -0.272, -0.647)),
    dot(c, vec3(1.0, -1.106, 1.703))
  );
}
`;
const BLIT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex;
void main() {
  outColor = vec4(texture(uTex, vUv).rgb, 1.0);
}`;
/** Bright-pass for the bloom chain: only real highlights survive. */
const BRIGHT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex;
uniform float uThreshold;
void main() {
  vec3 c = texture(uTex, vUv).rgb;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float knee = clamp((luma - uThreshold) / max(0.0001, 1.0 - uThreshold), 0.0, 1.0);
  outColor = vec4(c * knee * knee, 1.0);
}`;
/** Separable Gaussian blur. uDir is one texel step along the blur axis. */
const BLUR_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex;
uniform vec2 uDir;
void main() {
  vec3 sum = texture(uTex, vUv).rgb * 0.227027;
  sum += texture(uTex, vUv + uDir).rgb * 0.1945946;
  sum += texture(uTex, vUv - uDir).rgb * 0.1945946;
  sum += texture(uTex, vUv + uDir * 2.0).rgb * 0.1216216;
  sum += texture(uTex, vUv - uDir * 2.0).rgb * 0.1216216;
  sum += texture(uTex, vUv + uDir * 3.0).rgb * 0.054054;
  sum += texture(uTex, vUv - uDir * 3.0).rgb * 0.054054;
  sum += texture(uTex, vUv + uDir * 4.0).rgb * 0.016216;
  sum += texture(uTex, vUv - uDir * 4.0).rgb * 0.016216;
  outColor = vec4(sum, 1.0);
}`;
/** Digital camera + lossy codec pre-stage: blocks, chroma subsampling,
mosquito noise, sharpening halos and light banding. */
const DIGITAL_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uTex;
uniform vec2 uRes;
uniform float uTime;
uniform float uStrength;
uniform float uMode;
${NOISE}

void main() {
  vec2 px = vUv * uRes;
  vec2 block = floor(px / 8.0) * 8.0;
  vec3 c = texture(uTex, vUv).rgb;
  /* Four taps inside the 8x8 block stand in for the codec's block average. */
  vec3 avg = (
    texture(uTex, (block + vec2(2.5, 2.5)) / uRes).rgb +
    texture(uTex, (block + vec2(6.5, 2.5)) / uRes).rgb +
    texture(uTex, (block + vec2(2.5, 6.5)) / uRes).rgb +
    texture(uTex, (block + vec2(6.5, 6.5)) / uRes).rgb) * 0.25;
  vec3 w = vec3(0.2126, 0.7152, 0.0722);
  float luma = dot(c, w);
  float avgLuma = dot(avg, w);

  /* Mode weights: 0 webcam, 1 video call, 2 MiniDV. */
  float web = uMode < 0.5 ? 1.0 : 0.0;
  float call = abs(uMode - 1.0) < 0.5 ? 1.0 : 0.0;
  float mini = uMode > 1.5 ? 1.0 : 0.0;
  float s = clamp(uStrength, 0.0, 1.0);

  float blockAmt = (web * 0.45 + call * 0.7 + mini * 0.28) * s;
  float chromaAmt = (web * 0.5 + call * 0.78 + mini * 0.32) * s;
  float mosquito = (web * 0.8 + call * 0.5 + mini * 0.35) * s;
  float sharpen = (web * 0.15 + call * 0.1 + mini * 0.5) * s;
  float banding = (web * 0.1 + call * 0.18 + mini * 0.3) * s;
  float levels = web * 64.0 + call * 40.0 + mini * 96.0;

  /* 8x8 blockiness, then a luma-preserving chroma subsample from the block. */
  c = mix(c, avg, blockAmt);
  vec3 subbed = avg + (luma - avgLuma);
  c = mix(c, subbed, chromaAmt);

  /* Mosquito noise around edges. */
  float edge = abs(luma - avgLuma);
  float n = hash12(px + vec2(uTime * 61.0, uTime * 37.0)) - 0.5;
  c += n * edge * mosquito * 1.6;

  /* Sharpening halos and compression banding. */
  c += (c - avg) * sharpen;
  float q = floor(luma * levels + 0.5) / max(levels, 1.0);
  c += (q - luma) * banding;

  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;
const NTSC_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uTex;
uniform vec2 uRes;
uniform float uTime;
uniform float uChroma;
uniform float uNoise;
uniform float uTracking;
uniform float uHead;
uniform float uJitter;
uniform float uWear;
uniform float uSharp;
${NOISE}
${YIQ}

vec3 tap(vec2 uv) {
  return rgb2yiq(texture(uTex, clamp(uv, 0.0, 1.0)).rgb);
}

void main() {
  vec2 uv = vUv;
  float line = floor(uv.y * uRes.y);
  float texel = 1.0 / uRes.x;

  /* Line-locked jitter plus a slow wobble: the tape is never perfectly still. */
  float j = hash12(vec2(line, floor(uTime * 24.0)));
  uv.x += (j - 0.5) * uJitter * 0.010;
  uv.x += sin(uv.y * 97.0 + uTime * 2.9) * uJitter * 0.0018;

  /* Tracking bands travel up the field. */
  float band = pow(0.5 + 0.5 * sin(uv.y * 9.42 - uTime * 1.35), 8.0) * uTracking;
  uv.x += band * 0.030 * (hash12(vec2(line, floor(uTime * 18.0))) - 0.5);

  /* Head switching at the bottom of the field. */
  float head = (1.0 - smoothstep(0.0, 0.05, uv.y)) * uHead;
  uv.x += head * (0.028 + 0.020 * hash12(vec2(line, floor(uTime * 24.0))));

  vec3 centre = tap(uv);
  vec3 left = tap(uv - vec2(texel, 0.0));
  vec3 right = tap(uv + vec2(texel, 0.0));

  /* Aperture correction: sharpened luma, softened chroma. */
  float luma = centre.x + (centre.x - (left.x + right.x) * 0.5) * uSharp * 0.9;

  /* Band-limited I/Q with the classic one-pixel chroma delay. */
  vec2 bandwidth = left.yz * 0.25 + centre.yz * 0.5 + right.yz * 0.25;
  vec2 delayed = tap(uv + vec2(texel * 1.25, 0.0)).yz;
  vec2 chroma = mix(bandwidth, delayed, 0.22);
  chroma = mix(centre.yz, chroma, clamp(uChroma, 0.0, 1.0));

  /* Composite noise at two scales, so it reads as tape, not white static. */
  float fine = hash13(vec3(floor(uv * uRes), floor(uTime * 30.0)));
  float coarse = hash12(vec2(line, floor(uTime * 20.0)));
  luma += (fine - 0.5) * uNoise * 0.26 + (coarse - 0.5) * uNoise * 0.20;

  /* Wear: sparse dropouts and a faint vertical smear. */
  float dropout = step(0.9994, hash12(vec2(line, floor(uTime * 15.0))));
  luma += dropout * uWear * 0.30;
  luma += band * (fine - 0.5) * 0.30 + head * 0.06;

  vec3 rgb = yiq2rgb(vec3(luma, chroma));
  rgb = mix(rgb, vec3(dot(rgb, vec3(0.299, 0.587, 0.114))), uWear * 0.18);
  outColor = vec4(clamp(rgb, 0.0, 1.0), 1.0);
}`;
const GLITCH_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uTex;
uniform vec2 uRes;
uniform float uTime;
uniform float uRoll;
uniform float uTearing;
uniform float uSyncBend;
uniform float uSnow;
${NOISE}

void main() {
  vec2 uv = vUv;

  /* Vertical roll, stepped once per beat. */
  uv.y = fract(uv.y + uRoll * 0.09 * (0.5 + 0.5 * sin(uTime * 0.7)) + floor(uTime * 1.6) * uRoll * 0.02);

  /* Tearing: whole rows jump sideways. */
  float row = floor(uv.y * uRes.y);
  float band = step(0.72, hash12(vec2(floor(uTime * 8.0), floor(uv.y * 14.0))));
  uv.x += band * uTearing * 0.09 * (hash12(vec2(row, floor(uTime * 12.0))) - 0.5);

  /* Sync bend: a slow horizontal sway. */
  uv.x += sin(uv.y * 9.0 + uTime * 2.1) * uSyncBend * 0.012;

  vec3 color = texture(uTex, clamp(uv, 0.0, 1.0)).rgb;

  /* Roll blanking bar: a narrow band that travels up the frame. */
  float barPos = fract(uv.y - uTime * 0.18);
  float blank = smoothstep(0.022, 0.0, abs(barPos - 0.04)) * step(0.01, uRoll);
  color = mix(color, vec3(0.02), blank * 0.8);

  /* RF snow: sparse bright static. */
  float snow = hash12(uv * uRes + vec2(uTime * 91.0, uTime * 53.0));
  color = mix(color, vec3(snow), uSnow * smoothstep(0.55, 1.0, snow));

  outColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;
const CRT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uProc;
uniform sampler2D uSrc;
uniform sampler2D uBloom;
uniform vec2 uRes;
uniform float uSplit;
uniform float uScan;
uniform float uMask;
uniform float uHalo;
uniform float uCurve;
uniform float uVig;
uniform float uEnabled;

vec2 barrel(vec2 uv) {
  /* Pre-shrink, then expand: the corner lands on the frame edge instead of
     leaving a black ring around the tube. */
  vec2 p = (uv * 2.0 - 1.0) / (1.0 + uCurve * 0.22);
  p *= 1.0 + uCurve * 0.11 * dot(p, p);
  return p * 0.5 + 0.5;
}

/* Aperture grille: soft RGB stripes at native pixels, with a slot duty row. */
vec3 grille(float x) {
  float px = mod(x, 3.0);
  vec3 mask = vec3(
    smoothstep(1.7, 0.35, abs(px - 0.5)),
    smoothstep(1.7, 0.35, abs(px - 1.5)),
    smoothstep(1.7, 0.35, abs(px - 2.5))
  );
  /* Per-column normalisation keeps hue stable across a triad. The mean luma
     cost of that mask is ~0.643 per unit strength, corrected after the mix. */
  return mask / max(1e-3, mask.r + mask.g + mask.b);
}

void main() {
  vec2 uv = uEnabled > 0.5 ? barrel(vUv) : vUv;
  vec3 color = vec3(0.0);
  if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
    color = texture(uProc, uv).rgb;

    /* Beam scanlines: a thin, semi-transparent gap, never a solid black bar.
       Brighter pixels fill more of the gap; darker pixels keep a light dip. */
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    /* One bright and one dark device row per pair. Sampling at pixel centers
       would land every row on the cosine zero crossing, so step by row. */
    float phase = 0.5 + 0.5 * cos(3.14159265 * floor(gl_FragCoord.y));
    float gap = uScan * mix(0.60, 0.28, clamp(luma, 0.0, 1.0));
    float beam = 1.0 - gap * pow(1.0 - phase, 2.0);
    /* Energy compensation keeps the pass from dimming the whole picture. */
    color *= beam / max(0.55, 1.0 - 0.5 * gap);

    /* Aperture grille plus slot duty, with a gain that replaces the light the
       mask absorbs so midtones do not sink. */
    float slot = 0.94 + 0.06 * step(0.5, fract(gl_FragCoord.y * 0.5));
    color = mix(color, color * grille(gl_FragCoord.x) * slot, uMask);
    color /= max(0.15, 1.0 - uMask * 0.643);

    /* Bloom composites after the mask: light spills between the phosphors. */
    color += texture(uBloom, uv).rgb * uHalo;

    /* Gentle exposure lift so the tube reads bright, not dim. */
    color *= 1.06;

    /* Vignette. */
    float r = length(vUv - 0.5) * 1.414;
    color *= mix(1.0, smoothstep(1.05, 0.35, r), uVig);
  }

  /* Before / after: the source on the left of the split, processed on the right. */
  if (uSplit > 0.002 && vUv.x < uSplit) {
    color = texture(uSrc, vUv).rgb;
  }
  if (uSplit > 0.002 && abs(vUv.x - uSplit) < 1.5 / uRes.x) {
    color = vec3(0.92);
  }

  /* Keep highlights from flattening after the stacked gains and bloom. */
  color /= max(1.0, max(color.r, max(color.g, color.b)));
  outColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;
// ../../../projects/ntscrt-web/src/schema.ts
const FILTER_CHUNKY = "chunky";
const FILTER_SMOOTH = "smooth";
const CONTROLS = [
	{
		key: "resolution",
		kind: "select",
		label: "Sample width",
		group: "Signal",
		options: [
			{
				value: "256",
				label: "256 px"
			},
			{
				value: "320",
				label: "320 px"
			},
			{
				value: "480",
				label: "480 px"
			},
			{
				value: "640",
				label: "640 px"
			}
		],
		default: "320",
		hint: "The image is sampled at this width, then displayed large."
	},
	{
		key: "filter",
		kind: "select",
		label: "Downscale filter",
		group: "Signal",
		options: [{
			value: FILTER_CHUNKY,
			label: "Chunky (nearest)"
		}, {
			value: FILTER_SMOOTH,
			label: "Smooth (linear)"
		}],
		default: FILTER_CHUNKY
	},
	{
		key: "digital",
		kind: "toggle",
		label: "Digital pre-stage",
		group: "Signal",
		default: false,
		hint: "Simulates a camera and lossy codec ahead of the analog signal."
	},
	{
		key: "digitalMode",
		kind: "select",
		label: "Digital source",
		group: "Signal",
		options: [
			{
				value: "webcam",
				label: "Webcam"
			},
			{
				value: "call",
				label: "Video call"
			},
			{
				value: "minidv",
				label: "MiniDV"
			}
		],
		default: "webcam"
	},
	{
		key: "digitalStrength",
		kind: "range",
		label: "Digital strength",
		group: "Signal",
		min: 0,
		max: 1,
		step: .01,
		default: .6
	},
	{
		key: "ntscEnabled",
		kind: "toggle",
		label: "NTSC / VHS pass",
		group: "NTSC / VHS",
		default: true
	},
	{
		key: "chromaBleed",
		kind: "range",
		label: "Chroma bleed",
		group: "NTSC / VHS",
		min: 0,
		max: 1,
		step: .01,
		default: .42
	},
	{
		key: "ntscNoise",
		kind: "range",
		label: "Composite noise",
		group: "NTSC / VHS",
		min: 0,
		max: 1,
		step: .01,
		default: .2
	},
	{
		key: "tracking",
		kind: "range",
		label: "Tracking bands",
		group: "NTSC / VHS",
		min: 0,
		max: 1,
		step: .01,
		default: .28
	},
	{
		key: "headSwitch",
		kind: "range",
		label: "Head switching",
		group: "NTSC / VHS",
		min: 0,
		max: 1,
		step: .01,
		default: .32
	},
	{
		key: "jitter",
		kind: "range",
		label: "Horizontal jitter",
		group: "NTSC / VHS",
		min: 0,
		max: 1,
		step: .01,
		default: .26
	},
	{
		key: "wear",
		kind: "range",
		label: "Tape wear",
		group: "NTSC / VHS",
		min: 0,
		max: 1,
		step: .01,
		default: .18
	},
	{
		key: "sharpness",
		kind: "range",
		label: "Aperture sharpen",
		group: "NTSC / VHS",
		min: 0,
		max: 1,
		step: .01,
		default: .45
	},
	{
		key: "glitchEnabled",
		kind: "toggle",
		label: "TV glitch pass",
		group: "TV Glitch",
		default: true
	},
	{
		key: "roll",
		kind: "range",
		label: "Vertical roll",
		group: "TV Glitch",
		min: 0,
		max: 1,
		step: .01,
		default: .08
	},
	{
		key: "tearing",
		kind: "range",
		label: "Tearing",
		group: "TV Glitch",
		min: 0,
		max: 1,
		step: .01,
		default: .16
	},
	{
		key: "syncBend",
		kind: "range",
		label: "Sync bend",
		group: "TV Glitch",
		min: 0,
		max: 1,
		step: .01,
		default: .14
	},
	{
		key: "snow",
		kind: "range",
		label: "RF snow",
		group: "TV Glitch",
		min: 0,
		max: 1,
		step: .01,
		default: .05
	},
	{
		key: "crtEnabled",
		kind: "toggle",
		label: "CRT pass",
		group: "CRT",
		default: true
	},
	{
		key: "scanlines",
		kind: "range",
		label: "Scanlines",
		group: "CRT",
		min: 0,
		max: 1,
		step: .01,
		default: .44
	},
	{
		key: "mask",
		kind: "range",
		label: "Phosphor mask",
		group: "CRT",
		min: 0,
		max: 1,
		step: .01,
		default: .2
	},
	{
		key: "halation",
		kind: "range",
		label: "Bloom / halation",
		group: "CRT",
		min: 0,
		max: 1,
		step: .01,
		default: .5
	},
	{
		key: "bloomThreshold",
		kind: "range",
		label: "Bloom threshold",
		group: "CRT",
		min: 0,
		max: 1,
		step: .01,
		default: .6
	},
	{
		key: "bloomRadius",
		kind: "range",
		label: "Bloom radius",
		group: "CRT",
		min: .5,
		max: 4,
		step: .1,
		default: 1.8
	},
	{
		key: "curvature",
		kind: "range",
		label: "Curvature",
		group: "CRT",
		min: 0,
		max: 1,
		step: .01,
		default: .26
	},
	{
		key: "vignette",
		kind: "range",
		label: "Vignette",
		group: "CRT",
		min: 0,
		max: 1,
		step: .01,
		default: .22
	},
	{
		key: "exportFps",
		kind: "select",
		label: "Export frame rate",
		group: "Export",
		options: [
			{
				value: "24",
				label: "24 fps"
			},
			{
				value: "30",
				label: "30 fps"
			},
			{
				value: "60",
				label: "60 fps"
			}
		],
		default: "30",
		hint: "Offline render steps every frame; it does not record the screen."
	}
];
const GROUPS = [
	"Signal",
	"NTSC / VHS",
	"TV Glitch",
	"CRT",
	"Export"
];
const DEFAULTS = Object.fromEntries(CONTROLS.map((control) => [control.key, control.default]));
const withDefaults = (params) => ({
	...DEFAULTS,
	...params
});
const PRESETS = [
	{
		name: "Clean CRT",
		note: "Mild bleed, sharp tube",
		params: withDefaults({
			chromaBleed: .22,
			ntscNoise: .08,
			tracking: .05,
			headSwitch: .1,
			jitter: .08,
			wear: .05,
			roll: 0,
			tearing: 0,
			syncBend: .04,
			snow: 0,
			scanlines: .44,
			mask: .2,
			halation: .4,
			curvature: .26,
			vignette: .22
		})
	},
	{
		name: "Used VHS",
		note: "Rental-store dub",
		params: withDefaults({
			chromaBleed: .55,
			ntscNoise: .24,
			tracking: .34,
			headSwitch: .42,
			jitter: .3,
			wear: .28,
			roll: .06,
			tearing: .12,
			syncBend: .2,
			snow: .04,
			scanlines: .42,
			mask: .21,
			halation: .5,
			curvature: .32,
			vignette: .26
		})
	},
	{
		name: "Moldy Rental Tape",
		note: "Worn, tracked, noisy",
		params: withDefaults({
			chromaBleed: .7,
			ntscNoise: .34,
			tracking: .62,
			headSwitch: .6,
			jitter: .46,
			wear: .55,
			roll: .14,
			tearing: .22,
			syncBend: .3,
			snow: .12,
			scanlines: .38,
			mask: .2,
			halation: .58,
			curvature: .36,
			vignette: .3
		})
	},
	{
		name: "Glitchy Broadcast",
		note: "Broken sync, heavy snow",
		params: withDefaults({
			chromaBleed: .48,
			ntscNoise: .3,
			tracking: .4,
			headSwitch: .5,
			jitter: .5,
			wear: .2,
			roll: .55,
			tearing: .62,
			syncBend: .55,
			snow: .34,
			scanlines: .4,
			mask: .2,
			halation: .55,
			curvature: .24,
			vignette: .24
		})
	}
];
/** Clamp and type a raw value against the control that owns it. */
function cleanParams(raw) {
	const out = { ...DEFAULTS };
	for (const control of CONTROLS) {
		const value = raw[control.key];
		if (control.kind === "toggle") {
			if (typeof value === "boolean") out[control.key] = value;
		} else if (control.kind === "select") {
			if (typeof value === "string" && control.options.some((option) => option.value === value)) out[control.key] = value;
		} else if (typeof value === "number" && Number.isFinite(value)) out[control.key] = Math.min(control.max, Math.max(control.min, value));
	}
	return out;
}
const numberAt = (params, key) => Number(params[key]) || 0;
const boolAt = (params, key) => params[key] === true;
const stringAt = (params, key) => String(params[key] ?? "");
export { BLIT_FRAG, BLUR_FRAG, BRIGHT_FRAG, CONTROLS, CRT_FRAG, DEFAULTS, DIGITAL_FRAG, FILTER_CHUNKY, FILTER_SMOOTH, GLITCH_FRAG, GROUPS, NTSC_FRAG, PRESETS, VERT, boolAt, cleanParams, numberAt, stringAt };
