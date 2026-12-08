/**
 * Glam stickers (Phase 25, SPEC §5.4): sprites from the sticker atlas placed at anchors with the head's roll and a
 * perspective squash from yaw and pitch. `behind` stickers are multiplied by (1 − person) from the parts map.
 * `motion` is driven by `f.integral("rate")` (zero in a still). Identity for "{}", no stickers or amount 0.
 */
import { atlasLayout, rasterizeStickerAtlas, tileUV, TILE, ART_SIZE, uniqueEntries, type AtlasEntry, type AtlasLayout } from "../../glam/art/atlas";
import { InstancedQuads, uploadCanvas } from "../../glam/art/glx";
import { layoutSticker } from "../../glam/art/stickerLayout";
import { stickerArt } from "../../glam/art/stickers";
import { parsePayload } from "../../glam/payload";
import type { StickersPayload } from "../../glam/types";
import { GLSL_AUXST, GLSL_PARTS, partsUniforms } from "../edit/clipAux";
import { GLAM_PARAMS, identityPass } from "./glamparams";
import { registerPost, type PostContext, type PostInstance } from "./registry";
import type { FrameInput } from "../layers/registry";
import type { Target } from "../gl/core";

const SHADE = `
${GLSL_AUXST}
${GLSL_PARTS}
uniform sampler2D u_atlas;
vec4 shade() {
  vec2 q = v_q;
  if (v_ex.y > 0.5) q.x = -q.x;
  vec2 uv = mix(v_uv.xy, v_uv.zw, q * 0.5 + 0.5);
  vec4 t = texture(u_atlas, uv);
  vec3 c = t.a > 0.0 ? t.rgb / t.a : vec3(0.0);
  vec3 lin = srgb2lin(clamp(c, 0.0, 1.0)) * t.a;
  float k = v_col.a;
  if (v_ex.w > 0.5) k *= 1.0 - personAt(gl_FragCoord.xy / u_res);
  return vec4(lin * k, t.a * k);
}`;

function create(ctx: PostContext): PostInstance {
  const gl = ctx.gl;
  const copy = identityPass(ctx);
  const quads = new InstancedQuads(gl, SHADE, TILE / ART_SIZE);
  let cachedLayer = "";
  let tex: WebGLTexture | null = null;
  let layout: AtlasLayout = atlasLayout(1);
  let index: number[] = [];

  /** (Re)builds the atlas when the payload changed. */
  function atlasFor(layer: string, p: StickersPayload): void {
    if (layer === cachedLayer && tex) return;
    if (tex) gl.deleteTexture(tex);
    const list: AtlasEntry[] = p.stickers.map((s) => {
      const art = stickerArt(s.item.art);
      const defaults = art?.defaults ?? [];
      const colors = defaults.map((d, i) => s.item.colors?.[i] ?? d);
      return { id: s.item.art, colors };
    });
    const u = uniqueEntries(list);
    const r = rasterizeStickerAtlas(u.entries, ctx.seed);
    tex = uploadCanvas(gl, r.canvas, true);
    layout = r.layout;
    index = u.index;
    cachedLayer = layer;
  }

  return {
    render(input: Target, output: Target, f: FrameInput) {
      const layerStr = String(f.params.layer ?? "{}");
      const p = parsePayload<StickersPayload>(layerStr);
      const amount = Number(f.params.amount ?? 1);
      if (!p || p.stickers.length === 0 || !(amount > 0)) {
        copy.render(input, output, f);
        return;
      }
      atlasFor(layerStr, p);
      const s = f.integral("rate");
      const w = output.w, h = output.h;
      quads.begin();
      p.stickers.forEach((st, i) => {
        const face = p.faces[st.face];
        if (!face) return;
        const uv = tileUV(layout, index[i] as number);
        for (const sp of layoutSticker(st.item, face, p.aspect, s)) {
          quads.push(sp.cx * w, sp.cy * h, sp.halfW * w, sp.halfH * w, 1, 1, 1, sp.alpha * Math.min(1, amount), sp.rot, sp.mirror ? 1 : 0, 0, st.item.behind ? 1 : 0, uv[0], uv[1], uv[2], uv[3]);
        }
      });
      copy.render(input, output, f);
      output.bind();
      quads.draw(w, h, (prog) => {
        prog.tex("u_atlas", 0, tex);
        partsUniforms(gl, prog, 1);
      });
    },
    dispose() {
      if (tex) gl.deleteTexture(tex);
      quads.dispose();
      copy.dispose();
    },
  };
}

registerPost({
  type: "glamstickers",
  label: "Glam stickers",
  kind: "pass",
  needs: ["parts"],
  params: GLAM_PARAMS,
  create,
});
