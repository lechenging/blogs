import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { serve } from '../bindings.mjs';

const read = name => readFile(new URL(name, import.meta.url));
const schema = (await read('../schema.sql')).toString();

function fixture() {
    const db = new DatabaseSync(':memory:');
    db.exec(schema);
    const files = new Map();
    const DB = {
        prepare(sql) {
            const stmt = db.prepare(sql);
            function bind(...args) {
                return {
                    bind,
                    all: () => ({ results: stmt.all(...args) }),
                    first: () => stmt.get(...args) || null,
                    run: () => stmt.run(...args)
                };
            }
            return bind();
        },
        batch(statements) {
            db.exec('BEGIN');
            try {
                statements.forEach(s => s.run());
                db.exec('COMMIT');
            } catch (err) {
                db.exec('ROLLBACK');
                throw err;
            }
        }
    };
    const MY_BUCKET = {
        async put(key, data) { files.set(key, await new Response(data).text()); },
        async get(key) { return files.has(key) ? new Response(files.get(key)) : null; },
        async delete(key) { files.delete(key); }
    };
    return { DB, MY_BUCKET, files, ADMIN_PASSWORD: 'test-only', R2_CUSTOM_DOMAIN: 'images.test' };
}

// Run the same HTTP assertions against the existing Functions or the compiled Worker.
async function legacy(request, env) {
    const name = new URL(request.url).pathname.split('/').pop();
    const source = await read('../../functions/api/' + name + '.js');
    const mod = await import('data:text/javascript;base64,' + source.toString('base64'));
    return (mod.onRequest || mod.onRequestPost)({ request, env });
}

let dispatch = legacy;
if (!process.argv.includes('--legacy')) {
    const { initSync, handle } = await import('../pkg/blog.js');
    initSync({ module: await read('../pkg/blog_bg.wasm') });
    dispatch = (req, env) => serve(handle, req, env);
}

function client(env) {
    return async (path, data, password = '', expected = 200) => {
        const req = new Request('https://blog.test/api/' + path, {
            method: data === undefined ? 'GET' : 'POST',
            headers: password ? { Authorization: password } : {},
            body: data instanceof FormData ? data : JSON.stringify(data)
        });
        const response = await dispatch(req, env);
        const raw = await response.text();
        assert.equal(response.status, expected, path + ': ' + raw);
        return expected === 200 ? JSON.parse(raw) : raw;
    };
}

test('login, config allowlist, password rotation and rejected writes', async () => {
    const env = fixture(), api = client(env), pw = env.ADMIN_PASSWORD;
    await api('auth', { action:'login', password:'wrong' }, '', 401);
    assert.ok((await api('auth', { action:'login', password:pw })).success);
    for (const path of ['posts', 'config', 'upload', 'delete', 'publish']) await api(path, {}, '', 401);
    await api('auth', { action:'change_password', password:pw, newPassword:'rotated' });
    await api('config', {}, pw, 401);
    await api('config', { site_title:'测试', site_subtitle:'博客', site_categories:['a'], site_series:[],
        site_nav_links:[], site_layout_mode:'standard', site_popular_limit:5, site_r2_domain:' https://images.test ' }, 'rotated');
    const config = await api('config');
    assert.equal(config.site_title, '测试');
    assert.equal(config.site_categories, '["a"]');
    assert.equal(config.site_popular_limit, '5');
    assert.equal(config.site_r2_domain, 'https://images.test');
    assert.ok(!('admin_password' in config));
});

test('R2 upload, post visibility, sorting, navigation, pagination, edits and cleanup', async () => {
    const env = fixture(), api = client(env), pw = env.ADMIN_PASSWORD;
    const form = new FormData();
    form.append('image', new File(['sample'], 'example.png', { type:'image/png' }));
    const { url } = await api('upload', form, pw);
    assert.ok(url.startsWith('https://images.test/'));
    const key = url.split('/').pop();
    assert.equal(env.files.get(key), 'sample');
    const post = { id:'a', title:'Rust', summary:'介绍', date:'2026-01-01', content:'![example](' + url + ')', category:'技术', series:'教程', weight:5 };
    await api('posts', post, pw);
    await api('posts', { ...post, id:'b', weight:1, title:'other', content:'text' }, pw);
    await api('posts', { ...post, id:'c', status:'draft', content:'draft' }, pw);
    assert.equal(env.files.get('posts/a.md'), post.content);
    assert.equal((await api('posts')).total, 2);
    assert.equal((await api('posts', undefined, pw)).total, 3);
    await api('posts?id=c', undefined, '', 404);
    assert.equal((await api('posts?id=c', undefined, pw)).status, 'draft');
    assert.equal((await api('posts?limit=1&page=2')).results[0].id, 'b');
    assert.equal((await api('posts?q=Rust&category=技术&series=教程')).total, 1);
    assert.deepEqual(await api('posts?get_nav_meta=true'), { 教程:['技术'] });
    assert.equal((await api('views?id=a', {})).views, 1);
    await api('posts', { ...post, date:'2026-02-01' }, pw);
    assert.equal((await api('posts?id=a')).date, post.date);
    assert.equal((await api('posts?popular=1'))[0].views, 1);
    await api('comments', { post_id:'a', author:'reader', content:'hello' });
    await api('delete', { id:'a' }, pw);
    assert.ok(!env.files.has(key) && !env.files.has('posts/a.md'));
    assert.deepEqual(await api('comments?admin=true', undefined, pw), []);
    await api('posts?id=a', undefined, '', 404);
});

test('moderation, parent checks, public privacy and cascading hide/delete', async () => {
    const env = fixture(), api = client(env), pw = env.ADMIN_PASSWORD;
    await api('posts', { id:'a', title:'test', summary:'', content:'text', date:'2026-01-01' }, pw);
    const comment = { post_id:'a', author:'reader', email:'reader@test.invalid', content:'hi' };
    assert.equal((await api('comments', comment)).status, 'pending');
    await api('comments?admin=true', undefined, '', 401);
    const pending = () => api('comments?admin=true', undefined, pw);
    const visible = () => api('comments?post_id=a');
    const moderate = (id,status) => api('comments', { action:'moderate',id,status }, pw);
    const parent = (await pending())[0].id;
    assert.deepEqual(await visible(), []);
    await api('comments', { ...comment, parent_id:parent }, '', 400);
    await moderate(parent, 'approved');
    await api('comments', { ...comment, parent_id:parent });
    await moderate((await pending())[0].id, 'approved');
    const rows = await visible();
    assert.equal(rows.length, 2);
    assert.ok(rows.every(row => !('email' in row)));
    await moderate(parent, 'hidden');
    assert.deepEqual(await visible(), []);
    await api('comments', { action:'delete', id:parent }, pw);
    assert.deepEqual(await api('comments?admin=true&status=hidden', undefined, pw), []);
});

test('legacy GitHub publishing: UTF-8, SHA, index replacement (no network)', async t => {
    const env = { ...fixture(), GITHUB_TOKEN:'mock', REPO_OWNER:'owner', REPO_NAME:'repo' };
    const api = client(env);
    const writes = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        assert.ok(url.startsWith('https://api.github.com/repos/owner/repo/contents/'));
        if (init.method === 'PUT') {
            writes.push(JSON.parse(init.body));
            return Response.json({});
        }
        if (url.endsWith('/posts/a.md')) return new Response(null, { status:404 });
        return Response.json({ sha:'prev', content:Buffer.from('[{"id":"a"},{"id":"b"}]').toString('base64') });
    });
    await api('publish', { id:'a', title:'博客', content:'正文', date:'2026-01-01', summary:'' }, env.ADMIN_PASSWORD);
    assert.equal(Buffer.from(writes[0].content,'base64').toString(), '正文');
    assert.equal(writes[1].sha, 'prev');
    assert.deepEqual(JSON.parse(Buffer.from(writes[1].content,'base64').toString()).map(v=>v.id), ['a','b']);
});
