import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import fs from 'fs';
import path from 'path';

/**
 * ★ Vite 插件：TTS 文件写入 API
 * 允许浏览器端将预生成的 TTS 音频保存到 assets/tts/ 目录
 */
function ttsFileWritePlugin(): Plugin {
  return {
    name: 'tts-file-write',
    configureServer(server) {
      // POST /api/tts-save/:filename - 保存音频文件
      server.middlewares.use('/api/tts-save', (req, res, next) => {
        if (req.method !== 'POST') return next();

        const fileName = req.url?.replace(/^\//, '') || '';
        if (!fileName || !/^[\w\-]+\.mp3$/.test(fileName)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: 'Invalid filename' }));
          return;
        }

        const ttsDir = path.resolve(__dirname, 'assets/tts');
        fs.mkdirSync(ttsDir, { recursive: true });

        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          const buffer = Buffer.concat(chunks);
          fs.writeFileSync(path.join(ttsDir, fileName), buffer);
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: true, size: buffer.length }));
        });
      });

      // POST /api/tts-manifest - 保存 manifest.json
      server.middlewares.use('/api/tts-manifest', (req, res, next) => {
        if (req.method !== 'POST') return next();

        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          const ttsDir = path.resolve(__dirname, 'assets/tts');
          fs.mkdirSync(ttsDir, { recursive: true });
          fs.writeFileSync(path.join(ttsDir, 'manifest.json'), Buffer.concat(chunks));
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: true }));
        });
      });

      // GET /api/tts-manifest - 读取 manifest.json
      server.middlewares.use('/api/tts-manifest-read', (req, res, next) => {
        if (req.method !== 'GET') return next();

        const manifestPath = path.resolve(__dirname, 'assets/tts/manifest.json');
        if (fs.existsSync(manifestPath)) {
          res.setHeader('Content-Type', 'application/json');
          res.end(fs.readFileSync(manifestPath, 'utf-8'));
        } else {
          res.setHeader('Content-Type', 'application/json');
          res.end('{}');
        }
      });
    },
  };
}

export default defineConfig({
  base: '/dev/substitute_love/',
  plugins: [ttsFileWritePlugin()],
  server: {
    port: 3000,
    open: true,
    proxy: {
      // ★ 火山引擎 TTS API 代理（解决 CORS 问题）
      '/api/volcano-tts': {
        target: 'https://openspeech.bytedance.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/volcano-tts/, '/api/v1/tts'),
      },
      // ★ MiniMax TTS API 代理 - 国内版
      '/api/minimax-tts-cn': {
        target: 'https://api.minimaxi.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/minimax-tts-cn/, ''),
      },
      // ★ MiniMax TTS API 代理 - 海外版
      '/api/minimax-tts-intl': {
        target: 'https://api.minimax.io',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/minimax-tts-intl/, ''),
      },
    },
  },
  build: {
    outDir: 'dist',
  },
});
