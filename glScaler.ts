import type { ScaleFilter } from './settings';

export interface GlOpts {
  filter: ScaleFilter;
  integer: boolean;
  /** 'fit' | '1' | '2' | '3' */
  zoom: string;
  box: () => { w: number; h: number };
}

const VS = `attribute vec2 p; varying vec2 uv;
void main(){ uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`;

// mode: 0 = nearest, 1 = bilinear, 2 = CRT（走査線 + 周辺減光）
const FS = `precision mediump float;
varying vec2 uv; uniform sampler2D tex; uniform vec2 srcSize; uniform float mode;
void main(){
  vec3 c = texture2D(tex, uv).rgb;
  if (mode > 1.5) {
    float scan = 0.80 + 0.20 * sin(uv.y * srcSize.y * 6.2831853);
    vec2 d = uv - 0.5;
    c *= scan * (1.0 - dot(d, d) * 0.5) * 1.12;
  }
  gl_FragColor = vec4(c, 1.0);
}`;

/**
 * v86 の canvas を WebGL テクスチャとして取り込み、GPU 側で拡大して別 canvas に描く。
 * v86 自体は 2D canvas にしか描画しないため、「WebGL スケーリング」はこの層で実現している。
 */
export class GlScaler {
  private raf = 0;
  private last = 0;
  private tex: WebGLTexture;
  private uMode: WebGLUniformLocation | null;
  private uSrc: WebGLUniformLocation | null;

  static create(canvas: HTMLCanvasElement): GlScaler | null {
    try {
      const gl = canvas.getContext('webgl', { alpha: false, antialias: false });
      return gl ? new GlScaler(canvas, gl) : null;
    } catch {
      return null;
    }
  }

  private constructor(
    private canvas: HTMLCanvasElement,
    private gl: WebGLRenderingContext,
  ) {
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader error');
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.uMode = gl.getUniformLocation(prog, 'mode');
    this.uSrc = gl.getUniformLocation(prog, 'srcSize');
  }

  start(src: () => HTMLCanvasElement | null, opts: () => GlOpts): void {
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      if (t - this.last < 33) return; // 約 30fps
      this.last = t;
      const s = src();
      if (!s || !s.width || !s.height) return;
      const o = opts();
      const gl = this.gl;
      const box = o.box();
      let k = o.zoom === 'fit' ? Math.min(box.w / s.width, box.h / s.height) : Number(o.zoom) || 1;
      if (o.integer) k = Math.max(1, Math.floor(k));
      k = Math.max(0.25, k);
      const cssW = Math.max(1, Math.round(s.width * k));
      const cssH = Math.max(1, Math.round(s.height * k));
      const dpr = window.devicePixelRatio || 1;
      const pw = Math.round(cssW * dpr);
      const ph = Math.round(cssH * dpr);
      if (this.canvas.width !== pw || this.canvas.height !== ph) {
        this.canvas.width = pw;
        this.canvas.height = ph;
      }
      this.canvas.style.width = `${cssW}px`;
      this.canvas.style.height = `${cssH}px`;
      gl.viewport(0, 0, pw, ph);
      const f = o.filter === 'nearest' ? gl.NEAREST : gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, s);
      gl.uniform1f(this.uMode, o.filter === 'crt' ? 2 : o.filter === 'linear' ? 1 : 0);
      gl.uniform2f(this.uSrc, s.width, s.height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
  }
}
