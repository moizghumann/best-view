import {
  DepthTexture, FloatType, HalfFloatType, LinearFilter, NearestFilter, NoBlending, OrthographicCamera, Mesh,
  Matrix4, PlaneGeometry, RGBAFormat, Scene, ShaderMaterial, UnsignedByteType, Vector2, Vector3, WebGLRenderTarget,
  type IUniform, type Object3D, type PerspectiveCamera, type Texture, type TextureDataType, type WebGLRenderer,
} from 'three';
import { LIGHT_GLSL, type Light } from './look.ts';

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
 * Turns the points and the model into the picture. First their plain colours and depths. Then
 * light, pixel by pixel. Then the capture layer on top. While the view stands still, each frame
 * refines the picture. While it moves, every frame is drawn whole and at full size.
 */
export class Pipeline {
  /** Depth of the last frame drawn, for the capture layer to hide behind. */
  readonly depth = { value: null as DepthTexture | null };
  readonly resolution = { value: new Vector2(1, 1) };
  /** Counts the frames of a still view, so that each can look in other directions. */
  private readonly turning = { value: 0 };
  private readonly renderer: WebGLRenderer;
  private readonly flat = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly stage = new Scene();
  private readonly solid: WebGLRenderTarget;
  private readonly lit: WebGLRenderTarget;
  /** The softened picture, at half the size. */
  private readonly soft: WebGLRenderTarget;
  private kept: WebGLRenderTarget;
  private spare: WebGLRenderTarget;
  private readonly probe: WebGLRenderTarget;
  private readonly shade;
  private readonly soften;
  private readonly settle;
  private readonly show;
  private readonly read;
  /** The softest anything gets, in pixels. */
  private readonly widest = { value: 0 };
  private samples = 0;

  constructor(renderer: WebGLRenderer, light: Light) {
    this.renderer = renderer;
    renderer.autoClear = false;
    const target = (type: TextureDataType, depthBuffer = false) => new WebGLRenderTarget(1, 1, {
      type, format: RGBAFormat, depthBuffer, minFilter: NearestFilter, magFilter: NearestFilter,
    });
    this.solid = target(UnsignedByteType, true);
    this.solid.depthTexture = new DepthTexture(1, 1, FloatType);
    this.depth.value = this.solid.depthTexture;
    this.lit = target(HalfFloatType, true);
    this.soft = target(HalfFloatType);
    this.soft.texture.minFilter = this.soft.texture.magFilter = LinearFilter;
    this.kept = target(HalfFloatType);
    this.spare = target(HalfFloatType);
    this.probe = target(UnsignedByteType);

    this.shade = pass({
      ...light,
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
      ${LIGHT_GLSL}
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
      float awayAt(float d) { return log2(near * far / (far - d * (far - near))); }
      float depthAt(vec2 uv) { return texture2D(depth, uv).x; }
      vec4 plainAt(vec2 uv) { return texture2D(picture, uv); }
      float away(vec2 uv) { return awayAt(depthAt(uv)); }

      // A small gap in the ground, or in a wall, with the same surface on both sides of it, is
      // filled in from there. Gaps between the steel of the tower are real, and stay open.
      float mend(inout vec4 plain) {
        for (int ring = 0; ring < 4; ring++) {
          float r = reach * (2.0 + float(ring * ring) * 1.7 + float(ring) * 1.3);
          vec4 sum = vec4(0.0);
          float weight = 0.0;
          for (int i = 0; i < 4; i++) {
            float a = (float(i) + float(ring) * 0.5) * 0.7853982;
            vec2 off = vec2(cos(a), sin(a)) * r / resolution;
            float d1 = depthAt(vUv + off);
            float d2 = depthAt(vUv - off);
            if (d1 >= 1.0 || d2 >= 1.0 || abs(awayAt(d1) - awayAt(d2)) > 0.12) continue;
            vec4 c1 = plainAt(vUv + off);
            vec4 c2 = plainAt(vUv - off);
            if (max(c1.a, c2.a) > 0.45) continue;
            sum += vec4((c1.rgb + c2.rgb) * 0.5, (d1 + d2) * 0.5);
            weight += 1.0;
          }
          if (weight > 1.5) {
            plain = vec4(sum.rgb / weight, 0.0);
            return sum.a / weight;
          }
        }
        return 1.0;
      }
      // The alpha of the result holds how far the light of each spot spreads, in pixels.
      void main() {
        float d = depthAt(vUv);
        vec4 plain = plainAt(vUv);
        if (d >= 1.0) {
          // Nothing that could have a gap lies above the horizon, a little way up.
          vec4 far_ = toWorld * vec4(vec3(vUv, 1.0) * 2.0 - 1.0, 1.0);
          vec3 ahead_ = far_.xyz / far_.w - eye;
          if (ahead_.y < length(ahead_.xz) * 0.12) d = mend(plain);
        }
        if (d >= 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, widest); return; }
        vec4 at = toWorld * vec4(vec3(vUv, d) * 2.0 - 1.0, 1.0);
        vec3 world = at.xyz / at.w;
        vec2 out_ = world.xz - center.xz;
        float outward = length(out_);

        // Eye-dome lighting: a pixel is darker the further it lies behind its neighbours.
        float mine = awayAt(d);
        float behind = 0.0;
        for (int i = 0; i < 8; i++) {
          float a = float(i) * 0.7853982;
          float r = reach * (i % 2 == 0 ? 1.0 : 2.0);
          behind += max(0.0, mine - away(vUv + vec2(cos(a), sin(a)) * r / resolution));
        }
        float light = mix(0.12, 1.0, exp(-behind / 8.0 * 38.0));
        vec3 color = lookAt(toLinear(plain.rgb), world, step(0.5, plain.a), outward) * light;

        // How far the tower's own distance is from the lens, and how far past it this lies.
        vec2 from = eye.xz - center.xz;
        float focus = length(from);
        float past = max(-dot(out_, from / max(focus, 0.01)), 0.0);
        float spread = min(widest, widest * smoothstep(9.0, 34.0, outward) * past / (past + max(focus, 12.0)) * 1.6);
        gl_FragColor = vec4(color, spread);
      }`);

    // What lies behind the tower softens with its distance, as through a lens focused on the tower.
    // The tower, and anything in front of it, is always sharp. It works the same on every frame, so
    // the view looks alike whether it moves or stands still. Half the size is plenty for a blur.
    this.soften = pass({
      picture: { value: this.lit.texture },
      resolution: this.resolution,
      widest: this.widest,
      turn: this.turning,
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
          float a = (float(i) + noise) * 2.3999632 + turn * 2.4;
          vec4 there = texture2D(picture, vUv + vec2(cos(a), sin(a)) * r / resolution);
          float w = smoothstep(r - 1.0, r + 1.0, there.a + 0.5) * step(0.5, there.a);
          sum += there.rgb * w;
          total += w;
        }
        gl_FragColor = vec4(sum / total, 1.0);
      }`);

    // Puts the soft land behind the sharp tower, and averages the frames of a still view.
    this.settle = pass({
      kept: { value: null },
      lit: { value: this.lit.texture },
      soft: { value: this.soft.texture },
      share: { value: 1 },
    }, /* glsl */`
      uniform sampler2D kept;
      uniform sampler2D lit;
      uniform sampler2D soft;
      uniform float share;
      varying vec2 vUv;
      void main() {
        vec4 here = texture2D(lit, vUv);
        vec3 now = here.a > 0.5 ? mix(here.rgb, texture2D(soft, vUv).rgb, smoothstep(0.5, 1.8, here.a)) : here.rgb;
        now = min(now, 4.0);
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

    // Copies depths, bit for bit, into colours that the page can read.
    this.read = pass({ depth: this.depth, corner: { value: new Vector2() } }, /* glsl */`
      uniform highp sampler2D depth;
      uniform vec2 corner;
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy + corner);
        float d = 1.0;
        if (p.x >= 0 && p.y >= 0 && p.x < textureSize(depth, 0).x && p.y < textureSize(depth, 0).y) d = texelFetch(depth, p, 0).x;
        uint bits = floatBitsToUint(d);
        gl_FragColor = vec4(uvec4(bits, bits >> 8, bits >> 16, bits >> 24) & 255u) / 255.0;
      }`);
  }

  setSize(width: number, height: number, pixelRatio: number) {
    const [w, h] = [Math.round(width * pixelRatio), Math.round(height * pixelRatio)];
    for (const target of [this.solid, this.lit, this.kept, this.spare]) target.setSize(w, h);
    this.soft.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
    this.resolution.value.set(w, h);
    this.shade.material.uniforms.reach!.value = Math.max(pixelRatio * 0.8, 1);
    this.samples = 0;
  }

  /**
   * Gets the graphics card ready for something it has not drawn yet, so that its first frame is as
   * quick as any other. Does it bit by bit: each call of the function it gives does one part, and
   * gives false once there is nothing left.
   */
  async prepare(scene: Object3D, camera: PerspectiveCamera): Promise<() => boolean> {
    const { renderer, solid, probe } = this;
    renderer.setRenderTarget(solid);
    const compiled = renderer.compileAsync(scene, camera);
    renderer.setRenderTarget(null);
    await compiled;
    const parts: Mesh[] = [];
    scene.traverse((part) => { if (part instanceof Mesh) parts.push(part); });
    const jobs = parts.flatMap((part) => {
      const map = (part.material as ShaderMaterial).uniforms.map?.value as Texture | null | undefined;
      return [...(map ? [() => renderer.initTexture(map)] : []), () => {
        const { frustumCulled, parent } = part;
        part.frustumCulled = false;
        renderer.setRenderTarget(probe);
        renderer.render(part, camera);
        renderer.setRenderTarget(null);
        part.frustumCulled = frustumCulled;
        part.parent = parent;
      }];
    });
    return () => {
      jobs.shift()?.();
      return jobs.length > 0;
    };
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
    this.samples = still ? this.samples + 1 : 1;
    this.turning.value = this.samples;
    shift(
      this.samples > 1 ? halton(this.samples, 2) - 0.5 : 0,
      this.samples > 1 ? halton(this.samples, 3) - 0.5 : 0);

    renderer.setRenderTarget(this.solid);
    renderer.clear();
    renderer.render(solid, camera);

    const { uniforms } = this.shade.material;
    uniforms.near!.value = camera.near;
    uniforms.far!.value = camera.far;
    (uniforms.toWorld!.value as Matrix4).multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    this.draw(this.shade, this.lit);
    this.draw(this.soften, this.soft);
    if (over.children.some((child) => child.visible)) {
      renderer.setRenderTarget(this.lit);
      renderer.clearDepth();
      renderer.render(over, camera);
    }

    this.settle.material.uniforms.kept!.value = this.kept.texture;
    this.settle.material.uniforms.share!.value = 1 / this.samples;
    this.draw(this.settle, this.spare);
    [this.kept, this.spare] = [this.spare, this.kept];

    this.show.material.uniforms.picture!.value = this.kept.texture;
    this.draw(this.show, null);
    shift(0, 0);
  }

  /**
   * How far things around a pixel of the last picture are, from 0 at the near end of the view to 1
   * where there is nothing. Gives a square of 2 × `reach` + 1 pixels a side, from its lower left.
   */
  depthsAround(x: number, y: number, reach: number): Float32Array {
    const side = reach * 2 + 1;
    this.probe.setSize(side, side);
    (this.read.material.uniforms.corner!.value as Vector2).set(Math.round(x) - reach, Math.round(y) - reach);
    this.draw(this.read, this.probe);
    const pixels = new Uint8Array(side * side * 4);
    this.renderer.readRenderTargetPixels(this.probe, 0, 0, side, side, pixels);
    this.renderer.setRenderTarget(null);
    return new Float32Array(pixels.buffer);
  }

  /** Runs one step over a whole picture. */
  private draw(quad: Mesh, into: WebGLRenderTarget | null) {
    this.renderer.setRenderTarget(into);
    this.stage.clear();
    this.stage.add(quad);
    this.renderer.render(this.stage, this.flat);
  }
}


