import {test} from 'node:test';
import assert from 'node:assert/strict';
import handler,{validate,message} from './request.js';
const sample={name:'Тест',phone:'+7 (999) 123-45-67',from:'Москва',to:'Казань',cargo:'6 паллет, 2 т',date:'2099-01-01',comment:'Нужна боковая погрузка',consent:true};
function response(){return {statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}};}
const request=body=>({method:'POST',headers:{'content-type':'application/json',host:'example.vercel.app',origin:'https://example.vercel.app'},body});
test('validation rejects missing fields, invalid phones, impossible dates and absent consent',()=>{
  assert.equal(validate(sample).from,'Москва');
  for(const change of [{name:''},{phone:'123'},{date:'2099-02-31'},{date:'2000-01-01'},{consent:false},{cargo:'x'.repeat(351)}]) assert.throws(()=>validate({...sample,...change}));
});
test('Telegram text includes every field and does not enable formatting',()=>{const text=message(validate(sample),'TEST');for(const key of ['name','phone','from','to','cargo','date','comment'])assert.ok(text.includes(sample[key]));});
test('endpoint only acknowledges a successful Telegram response',async()=>{
  const originalFetch=globalThis.fetch;
  process.env.TELEGRAM_BOT_TOKEN='test-token';process.env.TELEGRAM_CHAT_ID='test-chat';
  try{
    let payload;
    globalThis.fetch=async(url,options)=>{payload=JSON.parse(options.body);return {ok:true,json:async()=>({ok:true})};};
    let res=response();await handler(request(sample),res);assert.equal(res.statusCode,200);assert.equal(res.body.ok,true);assert.equal(payload.chat_id,'test-chat');assert.ok(payload.text.includes('Нужна боковая погрузка'));
    globalThis.fetch=async()=>({ok:false,json:async()=>({ok:false})});
    res=response();await handler(request(sample),res);assert.equal(res.statusCode,502);assert.equal(res.body.ok,undefined);
    delete process.env.TELEGRAM_BOT_TOKEN;
    res=response();await handler(request(sample),res);assert.equal(res.statusCode,503);
    res=response();await handler(request({...sample,website:'spam'}),res);assert.equal(res.statusCode,400);
    res=response();await handler({...request(sample),headers:{...request(sample).headers,origin:'https://other.example'}},res);assert.equal(res.statusCode,403);
  }finally{globalThis.fetch=originalFetch;delete process.env.TELEGRAM_BOT_TOKEN;delete process.env.TELEGRAM_CHAT_ID;}
});

test('a Telegram rate limit returns a retry hint without resending the request', async t => {
  t.mock.method(globalThis, 'fetch');
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  const originalChat = process.env.TELEGRAM_CHAT_ID;
  t.after(() => {
    if (originalToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = originalToken;
    if (originalChat === undefined) delete process.env.TELEGRAM_CHAT_ID;
    else process.env.TELEGRAM_CHAT_ID = originalChat;
  });
  process.env.TELEGRAM_BOT_TOKEN = 'test-token';
  process.env.TELEGRAM_CHAT_ID = 'test-chat';

  for (const [reply, expectedDelay] of [
    [JSON.stringify({ok: false, parameters: {retry_after: 12}}), '12'],
    [JSON.stringify({ok: false, parameters: {retry_after: -1}}), undefined],
    ['temporarily rate limited', undefined],
  ]) {
    fetch.mock.mockImplementation(async () => new Response(reply, {status: 429}));
    const callsBefore = fetch.mock.callCount();
    const res = response();
    await handler(request(sample), res);
    assert.equal(fetch.mock.callCount(), callsBefore + 1);
    assert.equal(res.statusCode, 503);
    assert.equal(res.headers['Retry-After'], expectedDelay);
    assert.match(res.body.error, expectedDelay ? /12 сек/ : /позже/);
    assert.equal(res.body.ok, undefined);
  }
});

test('transport and malformed delivery responses never acknowledge or retry an uncertain request', async t => {
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  const originalChat = process.env.TELEGRAM_CHAT_ID;
  t.after(() => {
    if (originalToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = originalToken;
    if (originalChat === undefined) delete process.env.TELEGRAM_CHAT_ID;
    else process.env.TELEGRAM_CHAT_ID = originalChat;
  });
  process.env.TELEGRAM_BOT_TOKEN = 'test-token';
  process.env.TELEGRAM_CHAT_ID = 'test-chat';
  t.mock.method(globalThis, 'fetch');

  const outcomes = [
    async () => { throw new Error('network unavailable'); },
    async () => new Response('not JSON', {status: 200}),
    async () => Response.json({ok: false}, {status: 200}),
  ];
  for (const outcome of outcomes) {
    fetch.mock.mockImplementation(outcome);
    const callsBefore = fetch.mock.callCount();
    const res = response();
    await handler(request(sample), res);
    assert.equal(fetch.mock.callCount(), callsBefore + 1, 'must not retry a possibly delivered request');
    assert.equal(res.statusCode, 502);
    assert.equal(res.body.ok, undefined);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.doesNotMatch(res.body.error, /test-token|test-chat|network unavailable/);
  }
});
