import { useEffect, useRef, useState } from 'react'
import bodyUrl from '../assets/character.webp'
import { formatDelta, type Attr } from '../progress/character.ts'

/**
 * The glowing character. The body image is only used as a silhouette mask; everything
 * visible is drawn by a fragment shader: soft color fields per zone (brightness = level),
 * a dark core with light gathering at the edges, a beating heart and film grain.
 * Labels and tap targets are an SVG overlay in the same image coordinates.
 */

const IW = 1024
const IH = 1536
const CROP = { x: 80, y: 30, w: 864, h: 1450 }

/** Shader zone order: the heart blob belongs to zone 1. */
const KEYS: Attr[] = ['mental', 'cardio', 'strength', 'mobility']
const NAMES: Record<Attr, string> = { mental: 'MENTAL', cardio: 'CARDIO', strength: 'STRENGTH', mobility: 'MOBILITY' }

// Soft fields in image pixels: [zone, cx, cy, rx, ry]. Index 2 is the heart.
const B: [Attr, number, number, number, number][] = [
  ['mental', 505, 115, 72, 100], ['mental', 505, 240, 40, 40],
  ['cardio', 560, 392, 66, 60],
  ['strength', 448, 330, 80, 60], ['strength', 578, 330, 80, 60],
  ['strength', 372, 330, 55, 70], ['strength', 652, 330, 55, 70],
  ['strength', 345, 440, 45, 95], ['strength', 680, 440, 45, 95],
  ['strength', 320, 610, 38, 110], ['strength', 705, 610, 38, 110],
  ['strength', 512, 490, 90, 110],
  ['strength', 452, 790, 75, 170], ['strength', 574, 790, 75, 170],
  ['strength', 448, 1110, 50, 130], ['strength', 578, 1110, 50, 130],
  ['strength', 440, 1340, 45, 50], ['strength', 585, 1340, 45, 50],
  ['mobility', 385, 300, 45, 40], ['mobility', 640, 300, 45, 40],
  ['mobility', 322, 515, 40, 32], ['mobility', 690, 515, 40, 32],
  ['mobility', 314, 712, 34, 28], ['mobility', 706, 712, 34, 28],
  ['mobility', 447, 645, 42, 30], ['mobility', 578, 645, 42, 30],
  ['mobility', 443, 985, 50, 44], ['mobility', 580, 985, 50, 44],
  ['mobility', 447, 1250, 38, 30], ['mobility', 576, 1250, 38, 30],
]

/** Label anchor on the body (image px), side and height of the label. */
const LABELS: Record<Attr, { a: [number, number]; right: boolean; y: number }> = {
  mental: { a: [540, 115], right: true, y: 115 },
  strength: { a: [350, 450], right: false, y: 450 },
  cardio: { a: [560, 392], right: true, y: 392 },
  mobility: { a: [443, 985], right: false, y: 985 },
}

const VS = `attribute vec2 p; varying vec2 uv; void main(){ uv = vec2((p.x+1.)/2., 1.-(p.y+1.)/2.); gl_Position = vec4(p,0.,1.); }`
const FS = `
precision highp float;
varying vec2 uv;
uniform sampler2D img;
uniform sampler2D halo;
uniform vec4 crop;
uniform vec2 size;
uniform vec4 blobs[${B.length}];
uniform float bz[${B.length}];
uniform vec4 level;
uniform vec3 col0; uniform vec3 col1; uniform vec3 col2; uniform vec3 col3;
uniform float t;

float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
vec3 zoneCol(float z){ return z < .5 ? col0 : z < 1.5 ? col1 : z < 2.5 ? col2 : col3; }
float zoneLv(float z){ return z < .5 ? level.x : z < 1.5 ? level.y : z < 2.5 ? level.z : level.w; }

void main(){
  vec2 px = crop.xy + uv * crop.zw;
  vec2 tuv = px / size;
  vec3 im = texture2D(img, tuv).rgb;
  float lum = max(im.r, max(im.g, im.b));
  float mask = smoothstep(.16, .32, lum);
  float hl = texture2D(halo, tuv).r;

  vec3 acc = vec3(0.); float wsum = 0.; float energy = 0.; float heart = 0.;
  for (int i = 0; i < ${B.length}; i++) {
    vec4 b = blobs[i];
    vec2 c = b.xy + vec2(sin(t*.6 + float(i))*4., cos(t*.5 + float(i)*1.7)*5.);
    vec2 d = (px - c) / b.zw;
    float w = exp(-dot(d,d) * 1.1);
    float z = bz[i];
    float lv = zoneLv(z);
    if (z > 2.5) w *= .7;
    if (i == 2) { w *= 1. + .35 * sin(t*5.4); heart = w; }
    acc += zoneCol(z) * w * (0.06 + lv * 1.15);
    wsum += w;
    energy += w * lv;
  }
  vec3 base = vec3(.05,.07,.16);
  vec3 field = wsum > 0. ? acc / (wsum + .35) : vec3(0.);
  float glow = clamp(energy * 1.2, 0., 1.);
  vec3 body = mix(base, field * 1.6, clamp(wsum, 0., 1.));
  body *= .55 + .6 * glow;

  float edge = clamp((1. - hl) * 1.8, 0., 1.);
  body *= .6 + .8 * pow(edge, .7);
  body += mask * pow(edge, 3.) * (.1 + .3 * glow + field * 1.1);
  body += col1 * heart * (.35 + level.y * 1.2);
  body += vec3(1.) * pow(heart, 6.) * (.3 + level.y * .7);

  vec3 outside = field * hl * .7 * (0.3 + glow);
  vec3 c = mix(outside, body, mask);
  float g = hash(gl_FragCoord.xy + floor(t * 24.)) - .5;
  c += g * (.06 + .05 * mask);
  gl_FragColor = vec4(c, 1.);
}`

/** Body mask from luminance, blurred: rim light and halo. */
function haloCanvas(img: HTMLImageElement) {
  const c = document.createElement('canvas')
  c.width = IW
  c.height = IH
  const x = c.getContext('2d', { willReadFrequently: true })!
  x.drawImage(img, 0, 0)
  const d = x.getImageData(0, 0, IW, IH)
  for (let i = 0; i < d.data.length; i += 4) {
    const v = Math.max(d.data[i], d.data[i + 1], d.data[i + 2]) > 60 ? 255 : 0
    d.data[i] = d.data[i + 1] = d.data[i + 2] = v
    d.data[i + 3] = 255
  }
  x.putImageData(d, 0, 0)
  const b = document.createElement('canvas')
  b.width = IW
  b.height = IH
  const y = b.getContext('2d')!
  y.filter = 'blur(26px)'
  y.drawImage(c, 0, 0)
  return b
}

function setup(gl: WebGLRenderingContext, colors: Record<Attr, [number, number, number]>) {
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader')
    return s
  }
  const prog = gl.createProgram()!
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS))
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS))
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link')
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'p')
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  const U = (n: string) => gl.getUniformLocation(prog, n)
  gl.uniform4f(U('crop'), CROP.x, CROP.y, CROP.w, CROP.h)
  gl.uniform2f(U('size'), IW, IH)
  gl.uniform4fv(U('blobs'), new Float32Array(B.flatMap(([, x, y, rx, ry]) => [x, y, rx, ry])))
  gl.uniform1fv(U('bz'), new Float32Array(B.map(([k]) => KEYS.indexOf(k))))
  KEYS.forEach((k, i) => gl.uniform3fv(U(`col${i}`), colors[k]))
  gl.uniform1i(U('img'), 0)
  gl.uniform1i(U('halo'), 1)
  return { level: U('level'), t: U('t') }
}

function texture(gl: WebGLRenderingContext, unit: number, source: TexImageSource) {
  gl.activeTexture(gl.TEXTURE0 + unit)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
}

export function CharacterStage({
  levels,
  deltas,
  colors,
  selected,
  onSelect,
}: {
  /** 0–100 per attribute. */
  levels: Record<Attr, number>
  /** Weekly change in points. */
  deltas: Record<Attr, number>
  colors: Record<Attr, [number, number, number]>
  selected: Attr | null
  onSelect: (a: Attr | null) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const target = useRef<number[]>([0, 0, 0, 0])
  const [fallback, setFallback] = useState(false)

  useEffect(() => {
    target.current = KEYS.map((k) => (selected && selected !== k ? 0.03 : levels[k] / 100))
  })

  useEffect(() => {
    const canvas = canvasRef.current!
    const gl = canvas.getContext('webgl', { premultipliedAlpha: false, antialias: true })
    if (!gl || gl.isContextLost()) {
      console.warn('No WebGL, showing the still image')
      setFallback(true)
      return
    }
    let u: ReturnType<typeof setup>
    try {
      u = setup(gl, colors)
    } catch (e) {
      console.warn('Character shader failed, showing the still image', e)
      setFallback(true)
      return
    }
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const shown = [...target.current]
    let raf = 0
    let ready = false
    let visible = true
    let disposed = false

    const frame = (ms: number) => {
      raf = 0
      if (disposed || !visible || document.hidden) return
      const r = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const w = Math.round(r.width * dpr)
      const h = Math.round(r.height * dpr)
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
        gl.viewport(0, 0, w, h)
      }
      target.current.forEach((v, i) => (shown[i] += (v - shown[i]) * 0.12))
      gl.uniform4f(u.level, shown[0], shown[1], shown[2], shown[3])
      gl.uniform1f(u.t, still ? 2 : ms / 1000)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      raf = requestAnimationFrame(frame)
    }
    const kick = () => {
      if (ready && !raf && visible && !document.hidden) raf = requestAnimationFrame(frame)
    }

    const img = new Image()
    img.onload = () => {
      if (disposed) return
      texture(gl, 0, img)
      texture(gl, 1, haloCanvas(img))
      ready = true
      kick()
    }
    img.onerror = () => {
      console.warn('Character image failed to load')
      setFallback(true)
    }
    img.src = bodyUrl

    // Only animate while on screen and the app is in front.
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting
      kick()
    })
    io.observe(canvas)
    document.addEventListener('visibilitychange', kick)

    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      io.disconnect()
      document.removeEventListener('visibilitychange', kick)
      // No loseContext(): StrictMode remounts on the same canvas and would get a dead context.
      // The context is freed with the canvas element.
    }
    // Colors are constant; the levels are read from the ref every frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const toggle = (k: Attr) => onSelect(selected === k ? null : k)

  return (
    <div className="relative w-full overflow-hidden bg-[#07080b]" style={{ aspectRatio: `${CROP.w} / ${CROP.h}` }}>
      {fallback ? (
        <img
          src={bodyUrl}
          alt=""
          className="absolute max-w-none"
          style={{
            width: `${(IW / CROP.w) * 100}%`,
            left: `${(-CROP.x / CROP.w) * 100}%`,
            top: `${(-CROP.y / CROP.h) * 100}%`,
          }}
        />
      ) : (
        <canvas ref={canvasRef} className="absolute inset-0 size-full" aria-hidden />
      )}
      <svg
        viewBox={`${CROP.x} ${CROP.y} ${CROP.w} ${CROP.h}`}
        preserveAspectRatio="xMidYMid meet"
        className="absolute inset-0 size-full select-none"
        role="group"
        aria-label="Charakter"
      >
        {/* Invisible tap targets on the body. */}
        {B.map(([k, x, y, rx, ry], i) => (
          <ellipse key={i} cx={x} cy={y} rx={rx * 0.8} ry={ry * 0.8} fill="transparent" className="cursor-pointer" onClick={() => toggle(k)} />
        ))}
        {KEYS.map((k) => {
          const l = LABELS[k]
          const [ax, ay] = l.a
          const ex = l.right ? 742 : 282
          const tx = l.right ? 756 : 268
          const anchor = l.right ? 'start' : 'end'
          const d = deltas[k]
          return (
            <g
              key={k}
              role="button"
              tabIndex={0}
              aria-pressed={selected === k}
              aria-label={`${NAMES[k]} ${Math.round(levels[k])}, ${formatDelta(d)} in 7 Tagen`}
              className="cursor-pointer outline-none"
              style={{ opacity: !selected || selected === k ? 1 : 0.28, transition: 'opacity 0.35s ease' }}
              onClick={() => toggle(k)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle(k))}
            >
              <path
                d={`M${ax} ${ay} L${l.right ? ax + 30 : ax - 30} ${l.y} L${ex} ${l.y}`}
                fill="none"
                stroke="rgba(255,255,255,.7)"
                strokeWidth={2}
              />
              <circle cx={ax} cy={ay} r={6} fill="#fff" />
              <text x={tx} y={l.y - 14} textAnchor={anchor} fontSize={22} letterSpacing={5} fontWeight={700} fill="rgba(255,255,255,.75)">
                {NAMES[k]}
              </text>
              <text x={tx} y={l.y + 46} textAnchor={anchor} fontSize={56} fontWeight={800} fill="#fff">
                {Math.round(levels[k])}
              </text>
              <text
                x={tx}
                y={l.y + 82}
                textAnchor={anchor}
                fontSize={24}
                fontWeight={700}
                fill={d >= 0.05 ? '#5ee39a' : d <= -0.05 ? '#ff8a7a' : 'rgba(255,255,255,.55)'}
              >
                {formatDelta(d)}
              </text>
              <rect x={l.right ? 742 : CROP.x} y={l.y - 50} width={202} height={145} fill="transparent" />
            </g>
          )
        })}
      </svg>
    </div>
  )
}
