import {
  DepthTexture, FloatType, HalfFloatType, NearestFilter, NoBlending, OrthographicCamera, Mesh,
  PlaneGeometry, RGBAFormat, Scene, ShaderMaterial, Vector2, WebGLRenderTarget,
  type IUniform, type PerspectiveCamera, type WebGLRenderer,
} from 'three';

/** Still frames averaged into one, each shifted by part of a pixel. */
const SAMPLES = 32;

/** Called with parts of a pixel, then parts of the lens. */
export type Shift = (x: number, y: number, lensX: number, lensY: number) => void;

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
  private readonly shaded: WebGLRenderTarget;
  private kept: WebGLRenderTarget;
  private spare: WebGLRenderTarget;
  private readonly shade;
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
    }, /* glsl */`
      uniform sampler2D picture;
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
      void main() {
        float here = texture2D(depth, vUv).x;
        if (here >= 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
        // Eye-dome lighting: a pixel is darker the further it lies behind its neighbours.
        float mine = away(vUv);
        float behind = 0.0;
        for (int i = 0; i < 8; i++) {
          float a = float(i) * 0.7853982;
          float r = reach * (i % 2 == 0 ? 1.0 : 2.0);
          behind += max(0.0, mine - away(vUv + vec2(cos(a), sin(a)) * r / resolution));
        }
        float light = exp(-behind / 8.0 * 38.0);
        gl_FragColor = vec4(texture2D(picture, vUv).rgb * mix(0.12, 1.0, light), 1.0);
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
    for (const target of [this.solid, this.shaded, this.kept, this.spare]) target.setSize(w, h);
    this.resolution.value.set(w, h);
    this.shade.material.uniforms.reach!.value = Math.max(pixelRatio * 0.8, 1);
    this.samples = 0;
  }

  /** Where on the lens, from -1 to 1 each way, the next frame is seen from. The middle comes first. */
  private get onLens(): [number, number] {
    if (this.samples < 2) return [0, 0];
    const [r, a] = [Math.sqrt(halton(this.samples, 5)), halton(this.samples, 7) * 2 * Math.PI];
    return [r * Math.cos(a), r * Math.sin(a)];
  }

  /** Whether standing still would still improve the picture. */
  get unfinished() { return this.samples < SAMPLES; }

  /**
   * Draws one frame. `still` adds to the frames before it; otherwise it starts over. `shift` moves
   * the picture by a part of a pixel and the eye by a part of the lens.
   */
  render(solid: Scene, over: Scene, camera: PerspectiveCamera, still: boolean, shift: Shift) {
    const { renderer } = this;
    if (!still) this.samples = 0;
    this.samples++;
    shift(
      this.samples > 1 ? halton(this.samples, 2) - 0.5 : 0,
      this.samples > 1 ? halton(this.samples, 3) - 0.5 : 0, ...this.onLens);

    renderer.setRenderTarget(this.solid);
    renderer.clear();
    renderer.render(solid, camera);

    this.shade.material.uniforms.near!.value = camera.near;
    this.shade.material.uniforms.far!.value = camera.far;
    renderer.setRenderTarget(this.shaded);
    renderer.clear();
    this.draw(this.shade);
    renderer.render(over, camera);

    this.average.material.uniforms.kept!.value = this.kept.texture;
    this.average.material.uniforms.share!.value = 1 / this.samples;
    renderer.setRenderTarget(this.spare);
    this.draw(this.average);
    [this.kept, this.spare] = [this.spare, this.kept];

    this.show.material.uniforms.picture!.value = this.kept.texture;
    renderer.setRenderTarget(null);
    this.draw(this.show);
    shift(0, 0, 0, 0);
  }

  private draw(quad: Mesh) {
    this.stage.clear();
    this.stage.add(quad);
    this.renderer.render(this.stage, this.flat);
  }
}
