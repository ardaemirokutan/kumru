// YALNIZ GELİŞTİRME: @kumru/ui'yi react-native-web ile tarayıcıda açar. Ürüne girmez.
// Motor: KUMRU_ENGINE (ör. http://127.0.0.1:7878, `node bin/kumru.js --demo` çıktısındaki adres). /api ve /img oraya vekillenir,
// böylece tarayıcı aynı kökende kalır (çerez + Origin denetimi motorun beklediği gibi çalışır).
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const engine = process.env.KUMRU_ENGINE || 'http://127.0.0.1:7878';
const shim = (f: string) => fileURLToPath(new URL(`./shims/${f}`, import.meta.url));
const exts = ['.web.tsx', '.web.ts', '.web.js', '.tsx', '.ts', '.js', '.jsx', '.json'];
const proxy = { target: engine, changeOrigin: true, configure: (p: any) => p.on('proxyReq', (r: any) => { if (r.getHeader('origin')) r.setHeader('origin', engine); }) };

export default defineConfig({
  plugins: [react()],
  resolve: {
    extensions: exts,
    alias: {
      'react-native': 'react-native-web',
      'react-native-svg': fileURLToPath(new URL('../node_modules/react-native-svg/lib/module/ReactNativeSVG.web.js', import.meta.url)),
      'react-native-webview': shim('webview.tsx'),
      '@react-native-clipboard/clipboard': shim('clipboard.ts'),
    },
  },
  // react-native-svg'nin web girişi (yerel fabric bileşenlerini içe aktarmaz).
  optimizeDeps: { rolldownOptions: { resolve: { extensions: exts } } },
  define: { __DEV__: 'true', global: 'globalThis' },
  server: { host: '127.0.0.1', port: Number(process.env.PORT || 5173), proxy: { '/api': proxy, '/img': proxy } },
});
