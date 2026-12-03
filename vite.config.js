import { defineConfig } from 'vite';
import apiLogHandler from './api/log.js';

function localApiLogPlugin() {
  const rewritePublicPrefix = (req, _res, next) => {
    if (req.url && /^\/(?:main\/)?public\//i.test(req.url)) {
      req.url = req.url.replace(/^\/(?:main\/)?public(?=\/)/i, '');
    }
    next();
  };
  return {
    name: 'local-api-log',
    configurePreviewServer(server) {
      server.middlewares.use(rewritePublicPrefix);
    },
    configureServer(server) {
      server.middlewares.use(rewritePublicPrefix);
      server.middlewares.use('/api/log', async (req, res) => {
        let rawBody = '';
        req.on('data', (chunk) => {
          rawBody += chunk;
        });
        req.on('end', async () => {
          try {
            req.body = rawBody ? JSON.parse(rawBody) : {};
          } catch {
            req.body = {};
          }
          const wrappedRes = {
            statusCode: 200,
            setHeader(k, v) {
              res.setHeader(k, v);
            },
            status(code) {
              this.statusCode = code;
              return this;
            },
            json(obj) {
              res.statusCode = this.statusCode;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify(obj));
            }
          };
          await apiLogHandler(req, wrappedRes);
        });
      });
    }
  };
}

const basePath = process.env.VITE_BASE_PATH || '/';

export default defineConfig({
  base: basePath,
  plugins: [localApiLogPlugin()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true
  },
  preview: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true
  }
});
