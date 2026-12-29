import {
  DepthTexture, FloatType, HalfFloatType, LinearFilter, NearestFilter, NoBlending, OrthographicCamera, Mesh,
  Matrix4, PlaneGeometry, RGBAFormat, Scene, ShaderMaterial, UnsignedByteType, Vector2, Vector3, WebGLRenderTarget,
  type IUniform, type PerspectiveCamera, type TextureDataType, type WebGLRenderer,
} from 'three';
import { LIGHT_GLSL, type Light } from './look.ts';

/** Still frames averaged into one, each shifted by part of a pixel. */
const SAMPLES = 48;
/** While the view moves, each frame still builds on about this many before it. */
const MOVING = 9;
/** The first still frames leave out most of what came before, which was never quite in place. */
const SETTLING = 3;

/** Called with parts of a pixel. */
export type Shift = (x: number, y: number) => void;

export interface Frame {
  /** What is reconstructed, and what is laid on top of it. */
  solid: Scene;
  over: Scene;
  camera: PerspectiveCamera;
  /** Nothing has changed since the last frame, so this one can only refine it. */
  still: boolean;
  shift: Shift;
  /**
   * How many pixels to draw anew, each way, as a share of the whole: 1 is all of them. With fewer,
   * each frame fills in other pixels of the picture, which stays at its full size.
   */
  share: number;
}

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
 * light, pixel by pixel. Then the capture layer on top. Every frame is laid over the ones before
 * it, moved to where things are now, so that even a moving picture is smooth and finely drawn.
 */
export class Pipeline {
  /** Depth of the last frame drawn, for the capture layer to hide behind. */
  readonly depth = { value: null as DepthTexture | null };
  readonly resolution = { value: new Vector2(1, 1) };
  /** The corner of the targets that the last frame was drawn into: in pixels, and as a share. */
  readonly size = { value: new Vector2(1, 1) };
  private readonly part = { value: new Vector2(1, 1) };
  private readonly softPart = { value: new Vector2(1, 1) };
  private readonly jitter = { value: new Vector2() };
  private readonly turning = { value: 0 };
  private grain = 1;
  /** Counts frames, so that each can draw other points and shift the picture another way. */
  turn = 0;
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
  private sharpest = 0;
  private samples = 0;
  /** Nothing has been drawn at this size yet. */
  private empty = true;
  /** From the world to the last picture, and from this picture back to the world. */
  private readonly before = new Matrix4();
  private readonly now = new Matrix4();
  private readonly back = new Matrix4();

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
    for (const { texture } of [this.kept, this.spare]) texture.minFilter = texture.magFilter = LinearFilter;
    this.probe = target(UnsignedByteType);

    this.shade = pass({
      ...light,
      picture: { value: this.solid.texture },
      depth: this.depth,
      size: this.size,
      part: this.part,
      turn: this.turning,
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
      uniform vec2 size;
      uniform vec2 part;
      uniform float reach;
      uniform float near;
      uniform float far;
      varying vec2 vUv;
      float awayAt(float d) { return log2(near * far / (far - d * (far - near))); }
      // The frame may fill only a corner of the textures.
      float depthAt(vec2 uv) { return texture2D(depth, clamp(uv, 0.5 / size, 1.0 - 0.5 / size) * part).x; }
      vec4 plainAt(vec2 uv) { return texture2D(picture, clamp(uv, 0.5 / size, 1.0 - 0.5 / size) * part); }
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
            vec2 off = vec2(cos(a), sin(a)) * r / size;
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
        float ofTower = step(0.5, plain.a);
        vec4 around = vec4(plain.rgb, 1.0);
        vec3 squares = plain.rgb * plain.rgb;
        // Each frame looks in four directions, and the next one in others. They add up to all round.
        float ahead = fract(turn * 0.6180340) * 1.5707963;
        for (int i = 0; i < 4; i++) {
          float a = float(i) * 1.5707963 + ahead;
          float r = reach * ((i + int(turn)) % 2 == 0 ? 1.0 : 2.0);
          vec2 beside = vUv + vec2(cos(a), sin(a)) * r / size;
          float theirs = away(beside);
          behind += max(0.0, mine - theirs);
          if (ofTower > 0.5 && abs(mine - theirs) < 0.012) {
            vec3 c = plainAt(beside).rgb;
            around += vec4(c, 1.0);
            squares += c * c;
          }
        }
        // A point on thin steel sometimes has the colour of what is behind it. Its neighbours tell.
        if (around.a > 2.5) {
          vec3 mean = around.rgb / around.a;
          vec3 range = sqrt(max(squares / around.a - mean * mean, 0.0)) * 0.7 + 0.01;
          plain.rgb = clamp(plain.rgb, mean - range, mean + range);
        }
        float light = mix(0.12, 1.0, exp(-behind / 4.0 * 38.0));

        float glow = (plain.a - ofTower * 0.5) / 0.49;
        vec3 color = lookAt(toLinear(plain.rgb), world, ofTower, outward) * light;
        // Whatever is on the move shines a little.
        glow = glow > 0.02 ? glow : 0.0;
        color = mix(color, vec3(0.55, 0.78, 1.0) * (0.25 + dot(plain.rgb, vec3(0.5))), glow * 0.75) + glow * glow * 0.35;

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
      size: this.size,
      part: this.part,
      widest: this.widest,
      turn: this.turning,
    }, /* glsl */`
      uniform sampler2D picture;
      uniform vec2 size;
      uniform vec2 part;
      uniform float widest;
      uniform float turn;
      varying vec2 vUv;
      const int TAPS = 9;
      void main() {
        if (widest < 0.3) { gl_FragColor = vec4(0.0); return; }
        vec4 here = texture2D(picture, vUv * part);
        // Beside the tower, look further for something soft. Sharp things keep to themselves.
        bool soft = here.a > 0.5;
        float reach = soft ? here.a : widest * 0.6;
        vec3 sum = soft ? here.rgb : here.rgb * 0.001;
        float total = soft ? 1.0 : 0.001;
        float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        for (int i = 0; i < TAPS; i++) {
          float r = sqrt((float(i) + 0.5) / float(TAPS)) * reach;
          float a = (float(i) + noise) * 2.3999632 + turn * 2.4;
          vec4 there = texture2D(picture, clamp(vUv + vec2(cos(a), sin(a)) * r / size, 0.5 / size, 1.0 - 0.5 / size) * part);
          float w = smoothstep(r - 1.0, r + 1.0, there.a + 0.5) * step(0.5, there.a);
          sum += there.rgb * w;
          total += w;
        }
        gl_FragColor = vec4(sum / total, 1.0);
      }`);

    // Lays the new frame over the ones before it. When the view has moved, each pixel looks up where
    // its spot was in the last picture, and what it finds there has to look like its surroundings now.
    // The alpha of the kept picture counts how many frames each pixel is made of.
    this.settle = pass({
      kept: { value: null },
      lit: { value: this.lit.texture },
      soft: { value: this.soft.texture },
      depth: this.depth,
      back: { value: this.back },
      before: { value: this.before },
      resolution: this.resolution,
      size: this.size,
      softPart: this.softPart,
      jitter: this.jitter,
      most: { value: 0 },
      still: { value: 0 },
    }, /* glsl */`
      uniform sampler2D kept;
      uniform sampler2D lit;
      uniform sampler2D soft;
      uniform highp sampler2D depth;
      uniform mat4 back;
      uniform mat4 before;
      uniform vec2 resolution;
      uniform vec2 size;
      uniform vec2 softPart;
      uniform vec2 jitter;
      uniform float most;
      uniform float still;
      varying vec2 vUv;
      const float COUNT = 64.0;

      // The new frame, softened where it should be. Its alpha says where the capture layer is.
      vec4 fresh(ivec2 p) {
        vec4 here = texelFetch(lit, p, 0);
        vec3 c = here.rgb;
        if (here.a > 0.5) c = mix(c, texture2D(soft, (vec2(p) + 0.5) / size * softPart).rgb, smoothstep(0.5, 1.8, here.a));
        return vec4(min(c, 4.0), clamp(-here.a, 0.0, 1.0));
      }

      // Reads between pixels without softening, which would add up from frame to frame.
      vec3 sharply(vec2 uv) {
        vec2 at = uv * resolution;
        vec2 middle = floor(at - 0.5) + 0.5;
        vec2 f = at - middle;
        vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
        vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
        vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
        vec2 w3 = f * f * (-0.5 + 0.5 * f);
        vec2 w12 = w1 + w2;
        vec2 a = (middle - 1.0) / resolution;
        vec2 b = (middle + w2 / w12) / resolution;
        vec2 c = (middle + 2.0) / resolution;
        vec4 sum = vec4(texture2D(kept, b).rgb, 1.0) * w12.x * w12.y;
        sum += vec4(texture2D(kept, vec2(b.x, a.y)).rgb, 1.0) * w12.x * w0.y;
        sum += vec4(texture2D(kept, vec2(a.x, b.y)).rgb, 1.0) * w0.x * w12.y;
        sum += vec4(texture2D(kept, vec2(c.x, b.y)).rgb, 1.0) * w3.x * w12.y;
        sum += vec4(texture2D(kept, vec2(b.x, c.y)).rgb, 1.0) * w12.x * w3.y;
        return max(sum.rgb / sum.a, 0.0);
      }

      void main() {
        // The new frame may have fewer pixels than the picture. This is the one nearest to here.
        ivec2 last = ivec2(size) - 1;
        vec2 here = vUv * size;
        ivec2 p = min(ivec2(here), last);
        vec4 now = fresh(p);
        if (still > 0.5) {
          vec4 old = texelFetch(kept, p, 0);
          float n = min(floor(old.a * COUNT + 0.5), most);
          gl_FragColor = vec4(mix(old.rgb, now.rgb, 1.0 / (n + 1.0)), (n + 1.0) / COUNT);
          return;
        }

        // Follow whatever is nearest around here, so that thin steel keeps its edges.
        vec3 at = vec3(vUv, texelFetch(depth, p, 0).x);
        for (int i = 0; i < 4; i++) {
          ivec2 off = ivec2(i % 2 * 2 - 1, i / 2 * 2 - 1);
          float d = texelFetch(depth, clamp(p + off, ivec2(0), last), 0).x;
          if (d < at.z) at = vec3(vUv + vec2(off) / size, d);
        }
        vec4 world = back * vec4(at * 2.0 - 1.0, 1.0);
        vec4 was = before * world;
        vec2 uv = vUv + (was.xy / was.w * 0.5 + 0.5) - at.xy;

        vec3 sum = now.rgb;
        vec3 squares = now.rgb * now.rgb;
        vec3 low = now.rgb;
        vec3 high = now.rgb;
        float over = now.a;
        for (int i = 0; i < 4; i++) {
          vec4 c = fresh(clamp(p + (i < 2 ? ivec2(i * 2 - 1, 0) : ivec2(0, i * 2 - 5)), ivec2(0), last));
          sum += c.rgb;
          squares += c.rgb * c.rgb;
          low = min(low, c.rgb);
          high = max(high, c.rgb);
          over = max(over, c.a);
        }
        vec3 mean = sum / 5.0;
        vec3 range = sqrt(max(squares / 5.0 - mean * mean, 0.0)) * 1.6 + 0.002;
        low = max(low, mean - range);
        high = min(high, mean + range);

        bool known = was.w > 0.0 && uv.x >= 0.0 && uv.y >= 0.0 && uv.x <= 1.0 && uv.y <= 1.0;
        float n = known ? min(texture2D(kept, uv).a * COUNT, mix(most, 2.0, over)) : 0.0;
        vec3 old = known ? clamp(sharply(uv), low, high) : now.rgb;
        // What was drawn further from the middle of this pixel says less about it.
        vec2 aside = vec2(p) + 0.5 + jitter - here;
        float w = size.x < resolution.x - 0.5 ? max(exp(-dot(aside, aside) * 2.2), 0.08) : 1.0;
        gl_FragColor = vec4(mix(old, now.rgb, w / (n + w)), (n + w) / COUNT);
      }`);

    this.show = pass({ picture: { value: null } }, /* glsl */`
      uniform sampler2D picture;
      varying vec2 vUv;
      float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy);
        ivec2 last = textureSize(picture, 0) - 1;
        vec3 c = texelFetch(picture, p, 0).rgb;
        vec3 n = texelFetch(picture, min(p + ivec2(0, 1), last), 0).rgb;
        vec3 s = texelFetch(picture, max(p - ivec2(0, 1), 0), 0).rgb;
        vec3 e = texelFetch(picture, min(p + ivec2(1, 0), last), 0).rgb;
        vec3 w = texelFetch(picture, max(p - ivec2(1, 0), 0), 0).rgb;
        // Brings out fine edges, but never beyond the brightest and darkest things next to them.
        vec3 low = min(c, min(min(n, s), min(e, w)));
        vec3 high = max(c, max(max(n, s), max(e, w)));
        c = clamp(c + (c - (n + s + e + w) * 0.25) * 0.55, low, high);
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
    this.grain = pixelRatio * 0.8;
    this.samples = 0;
    this.empty = true;
  }

  /** Whether standing still would still improve the picture. */
  get unfinished() { return this.samples < SAMPLES; }

  /** Softens what lies behind the tower, by at most `widest` pixels. */
  blur(camera: PerspectiveCamera, center: Vector3, widest: number) {
    const { uniforms } = this.shade.material;
    this.sharpest = widest;
    (uniforms.eye!.value as Vector3).copy(camera.position);
    (uniforms.center!.value as Vector3).copy(center);
  }

  /** Draws only into a corner of the targets, so that they never have to be made again. */
  private fit(share: number) {
    const { x, y } = this.resolution.value;
    const [w, h] = [Math.max(Math.round(x * share), 1), Math.max(Math.round(y * share), 1)];
    const [sw, sh] = [Math.ceil(w / 2), Math.ceil(h / 2)];
    this.size.value.set(w, h);
    this.part.value.set(w / x, h / y);
    this.softPart.value.set(sw / this.soft.width, sh / this.soft.height);
    this.solid.viewport.set(0, 0, w, h);
    this.lit.viewport.set(0, 0, w, h);
    this.soft.viewport.set(0, 0, sw, sh);
    this.widest.value = this.sharpest * share;
    this.shade.material.uniforms.reach!.value = Math.max(this.grain * share, 1);
  }

  render({ solid, over, camera, still, shift, share }: Frame) {
    const { renderer } = this;
    this.fit(share);
    this.samples = still ? this.samples + 1 : 0;
    this.turn++;

    shift(0, 0);
    this.before.copy(this.now);
    this.now.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.back.copy(this.now).invert();
    if (this.empty) this.before.copy(this.now);
    const place = this.turn % 64 + 1;
    const [across, down] = [halton(place, 2) - 0.5, halton(place, 3) - 0.5];
    this.jitter.value.set(across, -down);
    this.turning.value = this.turn % 1024;
    shift(across / share, down / share);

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

    const { most, still: rest, kept } = this.settle.material.uniforms as Record<string, IUniform>;
    kept!.value = this.kept.texture;
    rest!.value = still ? 1 : 0;
    most!.value = this.empty ? 0 : !still ? MOVING : this.samples === 1 ? SETTLING : SAMPLES;
    this.draw(this.settle, this.spare);
    [this.kept, this.spare] = [this.spare, this.kept];
    this.empty = false;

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


