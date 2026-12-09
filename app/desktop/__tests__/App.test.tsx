import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { NativeModules, Text } from 'react-native';

test('motoru başlatır, açılış anahtarıyla giriş yapar, oturumu gösterir', async () => {
  NativeModules.KumruEngine = { start: jest.fn().mockResolvedValue({ baseUrl: 'http://127.0.0.1:5000', token: 'k1' }) };
  const calls: Array<[string, RequestInit | undefined]> = [];
  globalThis.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    calls.push([url, init]);
    return { status: 200, json: async () => ({ authenticated: true, demo: true }) };
  }) as unknown as typeof fetch;
  const App = require('../App').default;

  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => { tree = ReactTestRenderer.create(<App />); });

  expect(calls[0][0]).toBe('http://127.0.0.1:5000/api/login');
  expect(calls[0][1]?.headers).toMatchObject({ origin: 'http://127.0.0.1:5000' });
  expect(JSON.parse(String(calls[0][1]?.body))).toEqual({ key: 'k1' });
  expect(tree.root.findAllByType(Text).map((t) => [t.props.children].flat().join('')).join('\n')).toContain('"authenticated": true');
});
