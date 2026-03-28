#!/usr/bin/env node
/**
 * ★ TTS 预生成脚本
 * 
 * 读取 main_events.json，提取所有 NPC 对话，
 * 调用 MiniMax API 生成语音文件，保存到 assets/tts/
 * 
 * 用法：
 *   node scripts/generate-tts.mjs --api-key YOUR_MINIMAX_API_KEY
 *   node scripts/generate-tts.mjs --api-key YOUR_KEY --force    # 重新生成所有
 *   node scripts/generate-tts.mjs --api-key YOUR_KEY --dry-run  # 只统计不生成
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// ========== 配置 ==========

const MINIMAX_VOICES = {
  'zhou_nianan': { voiceId: 'Chinese (Mandarin)_Warm_Girl', speed: 1.0, vol: 0.9, pitch: 0 },
  'lin_shiyu':   { voiceId: 'Chinese (Mandarin)_Crisp_Girl', speed: 1.15, vol: 1.0, pitch: 0 },
  'shen_zhaolu': { voiceId: 'Chinese (Mandarin)_IntellectualGirl', speed: 1.05, vol: 1.0, pitch: 0 },
  'default':     { voiceId: 'Chinese (Mandarin)_Warm_Girl', speed: 1.0, vol: 1.0, pitch: 0 },
};

const EMOTION_ADJUSTMENTS = {
  'happy':     { speed: 0.08, pitch: 1, intensity: 50 },
  'sad':       { speed: -0.1, pitch: -1, intensity: 40 },
  'angry':     { speed: 0.1, pitch: 0, intensity: 60 },
  'shy':       { speed: -0.03, pitch: 0, intensity: 30 },
  'surprised': { speed: 0.05, pitch: 1, intensity: 50 },
  'thinking':  { speed: -0.05, pitch: 0, intensity: 10 },
  'smirk':     { speed: 0, pitch: 0, intensity: 20 },
  'neutral':   { speed: 0, pitch: 0, intensity: 0 },
};

// ========== 文本预处理（与 TTSService 保持一致）==========

function preprocessText(text) {
  return text
    .replace(/（[^）]*）/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/【[^】]*】/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\.{3,}/g, '，')
    .replace(/…+/g, '，')
    .replace(/~+/g, '')
    .replace(/。{2,}/g, '。')
    .replace(/，{2,}/g, '，')
    .replace(/^，+/, '')
    .replace(/，+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function preprocessMiniMaxText(text, emotion) {
  let processed = preprocessText(text);
  processed = processed.replace(/，，+/g, '，');

  switch (emotion) {
    case 'sad':
      processed = '(sighs)' + processed;
      break;
    case 'happy':
      processed = processed.replace(/哈哈/g, '(laughs)');
      processed = processed.replace(/嘻嘻/g, '(chuckle)');
      break;
    case 'surprised':
      processed = '(gasps)' + processed;
      break;
  }
  return processed;
}

function inferEmotionFromText(text) {
  if ((text.match(/！/g) || []).length >= 2) return 'happy';
  if (text.includes('...') || text.includes('…')) return 'shy';
  if ((text.match(/？/g) || []).length >= 2) return 'surprised';
  if (/讨厌|生气|烦|可恶/.test(text)) return 'angry';
  if (/开心|高兴|太好了|哈哈|嘻嘻|嗯嗯/.test(text)) return 'happy';
  if (/难过|伤心|对不起|抱歉/.test(text)) return 'sad';
  if (/那个|其实|嗯|啊/.test(text) && text.includes('...')) return 'shy';
  if (/什么|怎么|为什么|真的吗/.test(text)) return 'surprised';
  return 'neutral';
}

// ========== 对话提取 ==========

function extractDialogues(scene, eventId = '') {
  const dialogues = [];
  for (const step of scene) {
    if (step.type === 'dialogue' && step.npcId && step.text) {
      dialogues.push({
        npcId: step.npcId,
        text: step.text,
        expression: step.expression || 'neutral',
        eventId,
      });
    }
    // 递归进入 endingBranch
    if (step.type === 'endingBranch' && step.conditions) {
      for (const cond of step.conditions) {
        if (cond.scene) {
          dialogues.push(...extractDialogues(cond.scene, `${eventId}/${cond.id || ''}`));
        }
      }
    }
  }
  return dialogues;
}

function extractAllDialogues() {
  const eventsPath = path.join(ROOT, 'story/main_events.json');
  const events = JSON.parse(fs.readFileSync(eventsPath, 'utf-8'));
  
  const dialogues = [];
  for (const event of events.events) {
    const eid = event.id || '';
    if (event.scene) {
      dialogues.push(...extractDialogues(event.scene, eid));
    }
    // branches
    if (event.branches) {
      for (const [flag, branch] of Object.entries(event.branches)) {
        if (branch.scene) {
          dialogues.push(...extractDialogues(branch.scene, `${eid}/${flag}`));
        }
      }
    }
  }
  return dialogues;
}

// ========== 生成缓存 key（与 TTSService.getCacheKey 一致）==========

function getCacheKey(npcId, text) {
  return `${npcId}:${text.substring(0, 30)}`;
}

// 生成文件名用的 hash
function getFileHash(npcId, text, expression) {
  const input = `${npcId}|${text}|${expression}`;
  return crypto.createHash('md5').update(input).digest('hex').substring(0, 12);
}

// ========== MiniMax API 调用 ==========

async function callMiniMaxTTS(apiKey, text, npcId, expression) {
  const voiceConfig = MINIMAX_VOICES[npcId] || MINIMAX_VOICES['default'];
  const effectiveEmotion = expression || inferEmotionFromText(text);
  const emotionAdjust = EMOTION_ADJUSTMENTS[effectiveEmotion] || {};

  const speed = Math.max(0.5, Math.min(2.0, voiceConfig.speed + (emotionAdjust.speed || 0)));
  const pitch = Math.max(-12, Math.min(12, voiceConfig.pitch + (emotionAdjust.pitch || 0)));
  const intensity = emotionAdjust.intensity || 0;

  const processedText = preprocessMiniMaxText(text, effectiveEmotion);

  const response = await fetch('https://api.minimax.io/v1/t2a_v2', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'speech-2.8-hd',
      text: processedText,
      stream: false,
      language_boost: 'Chinese',
      voice_setting: {
        voice_id: voiceConfig.voiceId,
        speed,
        vol: voiceConfig.vol,
        pitch,
      },
      audio_setting: {
        sample_rate: 32000,
        bitrate: 128000,
        format: 'mp3',
        channel: 1,
      },
      voice_modify: {
        pitch: 0,
        intensity,
        timbre: 0,
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  }

  const data = await response.json();
  if (data.base_resp?.status_code !== 0) {
    throw new Error(`MiniMax error: ${data.base_resp?.status_msg}`);
  }

  if (!data.data?.audio) {
    throw new Error('No audio data in response');
  }

  // hex → Buffer
  const audioHex = data.data.audio;
  const audioBuffer = Buffer.from(audioHex, 'hex');
  return audioBuffer;
}

// ========== 主流程 ==========

async function main() {
  const args = process.argv.slice(2);
  const apiKey = args.find((_, i) => args[i - 1] === '--api-key');
  const force = args.includes('--force');
  const dryRun = args.includes('--dry-run');

  if (!apiKey && !dryRun) {
    console.error('用法: node scripts/generate-tts.mjs --api-key YOUR_MINIMAX_API_KEY [--force] [--dry-run]');
    process.exit(1);
  }

  // 提取所有对话
  const dialogues = extractAllDialogues();
  console.log(`\n📋 共提取 ${dialogues.length} 条 NPC 对话\n`);

  // 去重（同一个 npcId + text + expression 只生成一次）
  const seen = new Set();
  const uniqueDialogues = dialogues.filter(d => {
    const key = `${d.npcId}|${d.text}|${d.expression}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  console.log(`🔍 去重后 ${uniqueDialogues.length} 条唯一对话\n`);

  // 按 NPC 统计
  const npcCounts = {};
  for (const d of uniqueDialogues) {
    npcCounts[d.npcId] = (npcCounts[d.npcId] || 0) + 1;
  }
  for (const [npc, count] of Object.entries(npcCounts)) {
    console.log(`  ${npc}: ${count} 条`);
  }

  if (dryRun) {
    console.log('\n🏁 dry-run 模式，不生成文件');
    return;
  }

  // 创建输出目录
  const outDir = path.join(ROOT, 'assets/tts');
  fs.mkdirSync(outDir, { recursive: true });

  // 加载已有 manifest
  const manifestPath = path.join(ROOT, 'assets/tts/manifest.json');
  let manifest = {};
  if (fs.existsSync(manifestPath) && !force) {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  }

  // 生成
  let generated = 0;
  let skipped = 0;
  let failed = 0;

  for (let i = 0; i < uniqueDialogues.length; i++) {
    const d = uniqueDialogues[i];
    const cacheKey = getCacheKey(d.npcId, d.text);
    const fileHash = getFileHash(d.npcId, d.text, d.expression);
    const fileName = `${d.npcId}_${fileHash}.mp3`;
    const filePath = path.join(outDir, fileName);

    // 检查是否已生成
    if (!force && manifest[cacheKey] && fs.existsSync(path.join(outDir, manifest[cacheKey]))) {
      skipped++;
      continue;
    }

    const progress = `[${i + 1}/${uniqueDialogues.length}]`;
    const preview = d.text.substring(0, 25);
    process.stdout.write(`${progress} ${d.npcId} "${preview}..." `);

    try {
      const audioBuffer = await callMiniMaxTTS(apiKey, d.text, d.npcId, d.expression);
      fs.writeFileSync(filePath, audioBuffer);
      manifest[cacheKey] = fileName;
      generated++;
      console.log(`✅ (${(audioBuffer.length / 1024).toFixed(1)}KB)`);

      // 保存 manifest（每条都保存，防止中断丢失进度）
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

      // 限速：MiniMax API 限制约 10 QPS
      await new Promise(r => setTimeout(r, 150));
    } catch (err) {
      failed++;
      console.log(`❌ ${err.message}`);
    }
  }

  // 最终保存 manifest
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  console.log(`\n========== 完成 ==========`);
  console.log(`✅ 生成: ${generated}`);
  console.log(`⏭️  跳过: ${skipped}`);
  console.log(`❌ 失败: ${failed}`);
  console.log(`📁 文件: ${outDir}`);
  console.log(`📋 Manifest: ${manifestPath}`);

  // 统计文件大小
  const files = fs.readdirSync(outDir).filter(f => f.endsWith('.mp3'));
  const totalSize = files.reduce((sum, f) => sum + fs.statSync(path.join(outDir, f)).size, 0);
  console.log(`💾 总大小: ${(totalSize / 1024 / 1024).toFixed(2)} MB (${files.length} 个文件)`);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
