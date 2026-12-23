// Request-scoped platform adapters. Route, permission and SQL decisions live in Rust.
export async function serve(handle, request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    const statement = ([sql, args]) => {
        const query = env.DB.prepare(sql);
        return args.length ? query.bind(...args) : query;
    };
    const bucket = env.MY_BUCKET;
    const operations = {
        async query(args) {
            return (await statement(args).all()).results;
        },
        async batch(queries) {
            await env.DB.batch(queries.map(statement));
        },
        async body() {
            return request.json();
        },
        async read(key) {
            const object = await bucket.get(key);
            return object ? object.text() : null;
        },
        async write([key, content]) {
            await bucket.put(key, content, { httpMetadata: { contentType: 'text/markdown; charset=utf-8' } });
        },
        async remove(key) {
            await bucket.delete(key);
        },
        async upload(stem) {
            const file = (await request.formData()).get('image');
            if (!file || typeof file === 'string') return null;
            const ext = file.name.match(/\.([a-z0-9]{1,12})$/i)?.[1] || 'bin';
            const key = stem + '.' + ext;
            await bucket.put(key, file.stream(), { httpMetadata: { contentType: file.type } });
            return key;
        },
        async github([path, change]) {
            const { GITHUB_TOKEN: token, REPO_OWNER: owner, REPO_NAME: repo } = env;
            if (!token || !owner || !repo) throw new Error('Missing GitHub settings');
            const headers = { Authorization: 'Bearer ' + token, 'User-Agent': 'blogs-rust', 'Content-Type': 'application/json' };
            const endpoint = 'https://api.github.com/repos/' + [owner, repo].map(encodeURIComponent).join('/') + '/contents/' + path.split('/').map(encodeURIComponent).join('/');
            const response = await fetch(endpoint, {
                method: change ? 'PUT' : 'GET', headers, redirect: 'error',
                body: change ? JSON.stringify(change) : undefined
            });
            if (!change && response.status === 404) return null;
            if (!response.ok) throw new Error('GitHub request failed');
            return change ? null : response.json();
        }
    };
    async function invoke(name, args) {
        const result = await operations[name](JSON.parse(args));
        return JSON.stringify(result ?? null);
    }
    try {
        const meta = {
            path: url.pathname, method: request.method, origin: url.origin,
            query: Object.fromEntries(url.searchParams),
            authorization: request.headers.get('Authorization') || '',
            password: env.ADMIN_PASSWORD || '',
            public_domain: env.R2_PUBLIC_DOMAIN || '',
            custom_domain: env.R2_CUSTOM_DOMAIN || '',
            now: Date.now(), nonce: crypto.randomUUID().replaceAll('-', '')
        };
        const { status, body, json } = JSON.parse(await handle(JSON.stringify(meta), invoke));
        return new Response(json ? JSON.stringify(body) : body, {
            status, headers: { 'Content-Type': json ? 'application/json' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
        });
    } catch {
        return new Response('Internal Server Error', { status: 500 });
    }
}
