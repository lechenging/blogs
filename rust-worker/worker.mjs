import { initSync, handle } from './pkg/blog.js';
import wasm from './pkg/blog_bg.wasm';
import { serve } from './bindings.mjs';

initSync({ module: wasm });

export default {
    fetch(request, env) {
        return serve(handle, request, env);
    }
};
