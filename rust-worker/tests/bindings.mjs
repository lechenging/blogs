import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serve } from '../bindings.mjs';

test('static requests bypass WASM', async () => {
    const env = { ASSETS: { fetch: req => new Response(req.url) } };
    const req = new Request('https://blog.test/resources/');
    assert.equal(await (await serve(null, req, env)).text(), req.url);
});

test('request metadata, parameter binding, storage and JSON responses', async () => {
    const req = new Request('https://blog.test/api/posts?category=技术', {
        method: 'POST', headers: { Authorization: 'example' }, body: '{"content":"测试"}'
    });
    const files = new Map();
    const env = {
        DB: { prepare: sql => ({ bind: (...args) => ({ all: () => ({ results:[sql,...args] }) }) }) },
        MY_BUCKET: {
            put: (key, text) => files.set(key, text),
            get: key => new Response(files.get(key)),
            delete: key => files.delete(key)
        }
    };
    const response = await serve(async (meta, invoke) => {
        const { method, path, authorization, query } = JSON.parse(meta);
        assert.deepEqual([method,path,authorization,query.category], ['POST','/api/posts','example','技术']);
        const call = async (name, args) => JSON.parse(await invoke(name, JSON.stringify(args)));
        const { content } = await call('body', null);
        assert.deepEqual(await call('query', ['SELECT ?', [content]]), ['SELECT ?', '测试']);
        await call('write', ['posts/a.md', content]);
        assert.equal(await call('read','posts/a.md'), content);
        await call('remove','posts/a.md');
        assert.equal(files.size, 0);
        return JSON.stringify({ status:200, json:true, body:{ success:true } });
    }, req, env);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success:true });
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('platform exceptions are not returned to callers', async () => {
    const response = await serve(() => { throw new Error('private'); }, new Request('https://blog.test/api/posts'), {});
    assert.equal(response.status, 500);
    assert.equal(await response.text(), 'Internal Server Error');
});
