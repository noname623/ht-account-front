import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.JMIX_PROXY_TARGET || 'http://localhost:9001';
  const proxy = {
    '/rest': {target, changeOrigin: true},
    '^/(as-login|aslogin|oauth2|\\.well-known|userinfo|connect|logout)(/|$)': {target, xfwd: true},
  };
  return {server: {proxy}, preview: {proxy}};
});
