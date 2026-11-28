import { defineConfig } from 'vite';
import apiLogHandler from './api/log.js';

function localApiLogPlugin() {
  return {
    name: 'local-api-log',
    configureServer(server) {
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

export default defineConfig({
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
