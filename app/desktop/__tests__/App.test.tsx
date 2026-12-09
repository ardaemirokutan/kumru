import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { NativeModules } from 'react-native';

jest.mock('@kumru/ui', () => ({ KumruApp: 'KumruApp' }), { virtual: true });

test('motoru başlatır ve KumruApp\'e motor adresi + windows platformunu verir', async () => {
  NativeModules.KumruEngine = { start: jest.fn().mockResolvedValue({ baseUrl: 'http://127.0.0.1:5000', token: 'k1' }) };
  const App = require('../App').default;

  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => { tree = ReactTestRenderer.create(<App />); });

  const app = tree.root.findByType('KumruApp' as never);
  expect(app.props.engine).toEqual({ baseUrl: 'http://127.0.0.1:5000', token: 'k1' });
  expect(app.props.platform).toBe('windows');
});
