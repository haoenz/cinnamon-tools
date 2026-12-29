// SPDX-License-Identifier: GPL-3.0-or-later
const {Cinnamon, Cogl, GLib, GObject} = imports.gi;

// The paint signal can run once for each view, including views that do not
// contain this card. Map stage units through the actual framebuffer viewport.
function sampleRect(box, stage, viewport, fb) {
    const [vx, vy, vw, vh] = viewport;
    const x = Math.round(vx + box.x * vw / stage.width);
    const y = Math.round(vy + box.y * vh / stage.height);
    const width = Math.round(box.width * vw / stage.width);
    const height = Math.round(box.height * vh / stage.height);
    if (width > 0 && height > 0 && x >= 0 && y >= 0 &&
        x + width <= fb.get_width() && y + height <= fb.get_height())
        return {x, y, width, height};
    return null;
}

function damage(clip, box) {
    if (!clip) return 'full';
    const right = box.x + box.width, bottom = box.y + box.height;
    for (let i = 0; i < clip.numRectangles(); i++) {
        const r = clip.getRectangle(i);
        if (r.x >= right || r.y >= bottom || r.x + r.width <= box.x || r.y + r.height <= box.y)
            continue;
        return r.x <= box.x && r.y <= box.y && r.x + r.width >= right && r.y + r.height >= bottom
            ? 'full' : 'partial';
    }
    return 'none';
}

// Pair adjacent taps of a nine-pixel filter using bilinear sampling.
// The weights per axis are [2, 5, 8, 11, 12, 11, 8, 5, 2] / 64.
// Only the backdrop goes through this shader, before St paints text and icons.
const FRAGMENT = `
    vec2 uv = cogl_tex_coord_in[0].xy;
    vec2 corner = abs(uv - 0.5) * cardSize - (cardSize * 0.5 - 16.0);
    if (length(max(corner, vec2(0.0))) > 15.5) discard;

    vec3 color = vec3(0.0);
    for (int i = -2; i <= 2; i++) {
        for (int j = -2; j <= 2; j++) {
            vec2 d = vec2(float(i), float(j));
            vec2 outer = step(vec2(1.5), abs(d));
            vec2 weight = (12.0 + 7.0 * abs(sign(d)) - 12.0 * outer) / 64.0;
            vec2 offset = sign(d) * mix(vec2(27.0 / 19.0), vec2(23.0 / 7.0), outer) / cardSize;
            color += texture2D(cogl_sampler0, uv + offset).rgb * weight.x * weight.y;
        }
    }
    cogl_color_out = vec4(color, 1.0);
`;

let Shader;
function createBuffer(rect, box) {
    if (!Shader) {
        // GTypes survive extension reloads.
        Shader = GObject.registerClass({GTypeName: 'NotificationPlusBlur' + Date.now()},
            class extends Cinnamon.GLSLEffect {
                vfunc_build_pipeline() {
                    this.add_glsl_snippet(Cinnamon.SnippetHook.FRAGMENT, 'uniform vec2 cardSize;', FRAGMENT, true);
                }
            });
    }
    const shader = new Shader();
    const pipeline = shader.get_pipeline();
    const texture = Cogl.Texture.new_with_size(rect.width, rect.height,
        Cogl.TextureFlags.NO_ATLAS | Cogl.TextureFlags.NO_SLICING, Cogl.PixelFormat.RGBA_8888_PRE);
    const target = Cogl.Offscreen.new_with_texture(texture);
    if (!target.allocate()) throw new Error('Notification backdrop allocation failed');
    pipeline.set_layer_texture(0, texture);
    pipeline.set_layer_wrap_mode(0, Cogl.PipelineWrapMode.CLAMP_TO_EDGE);
    pipeline.set_layer_filters(0, Cogl.PipelineFilter.LINEAR, Cogl.PipelineFilter.LINEAR);
    shader.set_uniform_float(shader.get_uniform_location('cardSize'), 2,
        [box.width / global.ui_scale, box.height / global.ui_scale]);
    return {target, pipeline, width: rect.width, height: rect.height};
}

function attach(actor) {
    if (!Cinnamon.GLSLEffect?.prototype.get_pipeline || !Cogl.blit_framebuffer) return;
    let buffer, pending = 0;
    let needsRedraw = false;
    function release() {
        if (pending) GLib.source_remove(pending);
        pending = 0;
        buffer = null;
    }
    const destroy = actor.connect('destroy', release);
    let id = actor.connect('paint', (a, context) => {
        // During fades the card may be redirected to its own offscreen layer.
        if (a.opacity !== 255 || a.is_in_clone_paint()) return;
        try {
            const [x, y] = a.get_transformed_position();
            const box = {x: Math.round(x), y: Math.round(y), width: a.width, height: a.height};
            const fb = context.get_framebuffer();
            const rect = sampleRect(box, global.stage, fb.get_viewport4fv(), fb);
            if (!rect) return;
            const update = damage(context.get_redraw_clip(), box);
            if (update === 'none') return;
            if (update === 'full') {
                needsRedraw = false;
                if (!buffer || buffer.width !== rect.width || buffer.height !== rect.height)
                    buffer = createBuffer(rect, box);
                if (!Cogl.blit_framebuffer(fb, buffer.target, rect.x, rect.y, 0, 0, rect.width, rect.height))
                    throw new Error('Notification backdrop copy failed');
                buffer.x = box.x;
                buffer.y = box.y;
            } else {
                // Outside the damage region the framebuffer may still contain
                // the previous banner. Never feed those pixels back into blur.
                if (!needsRedraw) {
                    needsRedraw = true;
                    // A redraw queued inside paint can be dropped by Clutter.
                    if (!pending) pending = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                        pending = 0;
                        if (needsRedraw) a.queue_redraw();
                        return GLib.SOURCE_REMOVE;
                    });
                }
                if (!buffer || buffer.x !== box.x || buffer.y !== box.y ||
                    buffer.width !== rect.width || buffer.height !== rect.height) return;
            }
            fb.draw_textured_rectangle(buffer.pipeline, 0, 0, a.width, a.height, 0, 0, 1, 1);
        } catch (error) {
            // Keep the normal translucent St background on unsupported drivers.
            needsRedraw = false;
            a.disconnect(id);
            id = 0;
            release();
            global.logError(error);
        }
    });
    // A menu survives both closing it and disabling the extension.
    return () => {
        actor.disconnect(destroy);
        if (id) actor.disconnect(id);
        release();
    };
}
