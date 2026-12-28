import {
  DepthTexture, FloatType, HalfFloatType, LinearFilter, NearestFilter, NoBlending, OrthographicCamera, Mesh,
  Matrix4, PlaneGeometry, RGBAFormat, Scene, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget,
  type IUniform, type PerspectiveCamera, type WebGLRenderer,
} from 'three';

/** Still frames averaged into one, each shifted by part of a pixel. */
const SAMPLES = 32;

/** Called with parts of a pixel. */
export type Shift = (x: number, y: number) => void;

const VERTEX = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

function pass(uniforms: Record<string, IUniform>, fragmentShader: string): Mesh<PlaneGeometry, ShaderMaterial> {
  const quad = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
    uniforms, fragmentShader, vertexShader: VERTEX, depthTest: false, depthWrite: false, blending: NoBlending,
  }));
  quad.frustumCulled = false;
  return quad;
}

/** Evenly spread numbers between 0 and 1: the usual way to place samples inside a pixel. */
function halton(index: number, base: number): number {
  let [result, share] = [0, 1];
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    share /= base;
    result += share * (i % base);
  }
  return result;
}

/**
 * Draws the cloud, shades it by depth so shapes read without any lighting, puts the capture layer
 * on top, and keeps refining the picture while the view stands still.
 */
export class Pipeline {
  /** Depth of the last frame drawn, for the capture layer to hide behind. */
  readonly depth = { value: null as DepthTexture | null };
  readonly resolution = { value: new Vector2(1, 1) };
  private readonly renderer: WebGLRenderer;
  private readonly flat = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly stage = new Scene();
  private readonly solid: WebGLRenderTarget;
  private readonly lit: WebGLRenderTarget;
  /** The softened picture, at half the size. */
  private readonly soft: WebGLRenderTarget;
  private readonly shaded: WebGLRenderTarget;
  private kept: WebGLRenderTarget;
  private spare: WebGLRenderTarget;
  private readonly shade;
  private readonly soften;
  private readonly join;
  /** The softest anything gets, in pixels. */
  private readonly widest = { value: 0 };
  private readonly average;
  private readonly show;
  private samples = 0;

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer;
    renderer.autoClear = false;
    const target = (type: typeof HalfFloatType | typeof FloatType, depthBuffer: boolean) => new WebGLRenderTarget(1, 1, {
      type, format: RGBAFormat, depthBuffer, minFilter: NearestFilter, magFilter: NearestFilter,
    });
    this.solid = target(HalfFloatType, true);
    this.solid.depthTexture = new DepthTexture(1, 1, FloatType);
    this.depth.value = this.solid.depthTexture;
    this.lit = target(HalfFloatType, false);
    this.soft = target(HalfFloatType, false);
    this.soft.texture.minFilter = this.soft.texture.magFilter = LinearFilter;
    this.shaded = target(HalfFloatType, true);
    this.kept = target(FloatType, false);
    this.spare = target(FloatType, false);

    this.shade = pass({
      picture: { value: this.solid.texture },
      depth: this.depth,
      resolution: this.resolution,
      reach: { value: 1 },
      near: { value: 0.1 },
      far: { value: 1000 },
      widest: this.widest,
      toWorld: { value: new Matrix4() },
      eye: { value: new Vector3() },
      center: { value: new Vector3() },
    }, /* glsl */`
      uniform sampler2D picture;
      uniform float widest;
      uniform mat4 toWorld;
      uniform vec3 eye;
      uniform vec3 center;
      uniform highp sampler2D depth;
      uniform vec2 resolution;
      uniform float reach;
      uniform float near;
      uniform float far;
      varying vec2 vUv;
      float away(vec2 uv) {
        float d = texture2D(depth, uv).x;
        return log2(near * far / (far - d * (far - near)));
      }
      // How far the light of a spot spreads, in pixels.
      float spread(float d) {
        vec4 at = toWorld * vec4(vec3(vUv, d) * 2.0 - 1.0, 1.0);
        vec2 spot = at.xz / at.w - center.xz;
        vec2 from = eye.xz - center.xz;
        float focus = length(from);
        float past = max(-dot(spot, from / max(focus, 0.01)), 0.0);   // metres behind the tower
        return min(widest, widest * smoothstep(9.0, 34.0, length(spot)) * past / (past + max(focus, 12.0)) * 1.6);
      }
      // The alpha of the result holds how soft each pixel is.
      void main() {
        float here = texture2D(depth, vUv).x;
        if (here >= 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, widest); return; }
        // Eye-dome lighting: a pixel is darker the further it lies behind its neighbours.
        float mine = away(vUv);
        float behind = 0.0;
        for (int i = 0; i < 8; i++) {
          float a = float(i) * 0.7853982;
          float r = reach * (i % 2 == 0 ? 1.0 : 2.0);
          behind += max(0.0, mine - away(vUv + vec2(cos(a), sin(a)) * r / resolution));
        }
        float light = exp(-behind / 8.0 * 38.0);
        gl_FragColor = vec4(texture2D(picture, vUv).rgb * mix(0.12, 1.0, light), spread(here));
      }`);

    // What lies behind the tower softens with its distance, as through a lens focused on the tower.
    // The tower, and anything in front of it, is always sharp. It works the same on every frame, so
    // the view looks alike whether it moves or stands still. Half the size is plenty for a blur.
    this.soften = pass({
      picture: { value: this.lit.texture },
      resolution: this.resolution,
      widest: this.widest,
      turn: { value: 0 },
    }, /* glsl */`
      uniform sampler2D picture;
      uniform vec2 resolution;
      uniform float widest;
      uniform float turn;
      varying vec2 vUv;
      const int TAPS = 20;
      void main() {
        if (widest < 0.3) { gl_FragColor = vec4(0.0); return; }
        vec4 here = texture2D(picture, vUv);
        // Beside the tower, look further for something soft. Sharp things keep to themselves.
        bool soft = here.a > 0.5;
        float reach = soft ? here.a : widest * 0.6;
        vec3 sum = soft ? here.rgb : here.rgb * 0.001;
        float total = soft ? 1.0 : 0.001;
        float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        for (int i = 0; i < TAPS; i++) {
          float r = sqrt((float(i) + 0.5) / float(TAPS)) * reach;
          float a = (float(i) + noise) * 2.3999632 + turn;
          vec4 there = texture2D(picture, vUv + vec2(cos(a), sin(a)) * r / resolution);
          float w = smoothstep(r - 1.0, r + 1.0, there.a + 0.5) * step(0.5, there.a);
          sum += there.rgb * w;
          total += w;
        }
        gl_FragColor = vec4(sum / total, 1.0);
      }`);
    this.join = pass({
      picture: { value: this.lit.texture }, soft: { value: this.soft.texture },
    }, /* glsl */`
      uniform sampler2D picture;
      uniform sampler2D soft;
      varying vec2 vUv;
      void main() {
        vec4 here = texture2D(picture, vUv);
        gl_FragColor = vec4(mix(here.rgb, texture2D(soft, vUv).rgb, smoothstep(0.5, 1.8, here.a)), 1.0);
      }`);

    this.average = pass({
      kept: { value: null }, fresh: { value: this.shaded.texture }, share: { value: 1 },
    }, /* glsl */`
      uniform sampler2D kept;
      uniform sampler2D fresh;
      uniform float share;
      varying vec2 vUv;
      void main() {
        vec3 now = min(texture2D(fresh, vUv).rgb, 4.0);
        gl_FragColor = vec4(share >= 1.0 ? now : mix(texture2D(kept, vUv).rgb, now, share), 1.0);
      }`);

    this.show = pass({ picture: { value: null } }, /* glsl */`
      uniform sampler2D picture;
      varying vec2 vUv;
      float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
      void main() {
        vec3 c = texture2D(picture, vUv).rgb;
        vec2 off = (vUv - 0.5) * vec2(1.0, 1.15);
        c *= 1.0 - smoothstep(0.12, 0.62, dot(off, off) * 1.6) * 0.65;
        c = c * (1.0 + c * 0.12) / (1.0 + c * 0.42);       // roll the highlights off, keep the blacks
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
        gl_FragColor.rgb += (grain(gl_FragCoord.xy) - 0.5) / 255.0;  // no bands in the dark
      }`);
  }

  setSize(width: number, height: number, pixelRatio: number) {
    const [w, h] = [Math.round(width * pixelRatio), Math.round(height * pixelRatio)];
    for (const target of [this.solid, this.lit, this.shaded, this.kept, this.spare]) target.setSize(w, h);
    this.soft.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
    this.resolution.value.set(w, h);
    this.shade.material.uniforms.reach!.value = Math.max(pixelRatio * 0.8, 1);
    this.samples = 0;
  }

  /** Whether standing still would still improve the picture. */
  get unfinished() { return this.samples < SAMPLES; }

  /** Softens what lies behind the tower, by at most `widest` pixels. */
  blur(camera: PerspectiveCamera, center: Vector3, widest: number) {
    const { uniforms } = this.shade.material;
    this.widest.value = widest;
    (uniforms.eye!.value as Vector3).copy(camera.position);
    (uniforms.center!.value as Vector3).copy(center);
  }

  /**
   * Draws one frame. `still` adds to the frames before it; otherwise it starts over. `shift` moves
   * the picture by a part of a pixel.
   */
  render(solid: Scene, over: Scene, camera: PerspectiveCamera, still: boolean, shift: Shift) {
    const { renderer } = this;
    if (!still) this.samples = 0;
    this.samples++;
    shift(
      this.samples > 1 ? halton(this.samples, 2) - 0.5 : 0,
      this.samples > 1 ? halton(this.samples, 3) - 0.5 : 0);

    renderer.setRenderTarget(this.solid);
    renderer.clear();
    renderer.render(solid, camera);

    this.shade.material.uniforms.near!.value = camera.near;
    this.shade.material.uniforms.far!.value = camera.far;
    (this.shade.material.uniforms.toWorld!.value as Matrix4)
      .multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    renderer.setRenderTarget(this.lit);
    this.draw(this.shade);
    this.soften.material.uniforms.turn!.value = this.samples * 2.4;
    renderer.setRenderTarget(this.soft);
    this.draw(this.soften);
    renderer.setRenderTarget(this.shaded);
    renderer.clear();
    this.draw(this.join);
    renderer.render(over, camera);

    this.average.material.uniforms.kept!.value = this.kept.texture;
    this.average.material.uniforms.share!.value = 1 / this.samples;
    renderer.setRenderTarget(this.spare);
    this.draw(this.average);
    [this.kept, this.spare] = [this.spare, this.kept];

    this.show.material.uniforms.picture!.value = this.kept.texture;
    renderer.setRenderTarget(null);
    this.draw(this.show);
    shift(0, 0);
  }

  private draw(quad: Mesh) {
    this.stage.clear();
    this.stage.add(quad);
    this.renderer.render(this.stage, this.flat);
  }
}
