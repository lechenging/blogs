import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const { createTestHarness } = createRequire(import.meta.url)('wrangler');
const password = randomUUID();
const harness = createTestHarness({
    workers: [{
        configPath: new URL('../wrangler.toml', import.meta.url),
        vars: { R2_CUSTOM_DOMAIN: 'images.test' },
        secrets: { ADMIN_PASSWORD: password }
    }]
});

try {
    const { url: local } = await harness.listen();
    const { DB, MY_BUCKET } = await harness.getWorker().getEnv();
    const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
    for (const sql of schema.split(';').filter(s => s.trim())) await DB.prepare(sql).run();

    async function request(path, body, auth = false, expected = 200) {
        const headers = auth ? { Authorization: password } : {};
        if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
        // Use Node's HTTP client so the multipart encoder matches the FormData implementation.
        const response = await fetch(new URL(path, local), {
            method: body === undefined ? 'GET' : 'POST', headers,
            body: body instanceof FormData ? body : JSON.stringify(body)
        });
        const text = await response.text();
        assert.equal(response.status, expected, path + ': ' + response.status + ' ' + text.slice(0, 150));
        return response.headers.get('Content-Type')?.includes('application/json') ? JSON.parse(text) : text;
    }

    for (const path of ['/', '/admin', '/resources/', '/assets/maoya.js', '/assets/maoya.svg', '/assets/neu.css']) {
        assert.ok((await request(path)).length > 0, path);
    }
    await request('/Cargo.toml', undefined, false, 404);
    await request('/api/unknown', undefined, false, 404);
    console.log('Static routes and API isolation passed');

    await request('/api/posts', {}, false, 401);
    assert.ok((await request('/api/auth', { action: 'login', password })).success);
    await request('/api/config', {
        site_title: '本地测试', site_subtitle: '', site_categories: ['技术'], site_series: [],
        site_nav_links: [], site_layout_mode: 'standard', site_popular_limit: 5,
        site_r2_domain: 'https://images.test'
    }, true);
    const config = await request('/api/config');
    assert.equal(config.site_title, '本地测试');
    assert.ok(!('admin_password' in config));
    const form = new FormData();
    form.append('image', new File(['sample'], 'test.png', { type: 'image/png' }));
    const { url } = await request('/api/upload', form, true);
    assert.equal(new URL(url).hostname, 'images.test');
    const imageKey = new URL(url).pathname.slice(1);
    assert.equal(await (await MY_BUCKET.get(imageKey)).text(), 'sample');
    const content = '![test](' + url + ')';
    await request('/api/posts', { id: 'demo', title: '测试', content, date: '2026-01-01' }, true);
    assert.equal(await (await MY_BUCKET.get('posts/demo.md')).text(), content);
    assert.equal((await request('/api/posts?id=demo')).title, '测试');
    assert.equal((await request('/api/views?id=demo', {})).views, 1);
    await request('/api/comments', { post_id: 'demo', author: 'reader', content: 'Hello' });
    const pending = await request('/api/comments?admin=true', undefined, true);
    assert.equal(pending.length, 1);
    await request('/api/comments', { action: 'moderate', id: pending[0].id, status: 'approved' }, true);
    assert.equal((await request('/api/comments?post_id=demo')).length, 1);
    await request('/api/delete', { id: 'demo' }, true);
    assert.equal(await MY_BUCKET.get(imageKey), null);
    assert.equal(await MY_BUCKET.get('posts/demo.md'), null);
    assert.equal((await request('/api/posts')).total, 0);
    assert.deepEqual(await request('/api/comments?post_id=demo'), []);
    console.log('Local Worker, D1, R2, auth and moderation passed');
} finally {
    await harness.close();
}
