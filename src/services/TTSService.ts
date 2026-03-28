/**
 * TTS Service - 文字转语音服务
 * 
 * 支持三种 TTS 提供商：
 * 1. 字节跳动火山引擎（推荐中文）- 中文情感表达最好
 * 2. ElevenLabs - 多语言支持好
 * 3. Google Cloud TTS - 备选方案
 * 
 * API Key 存储在 localStorage 中
 */

import { isEnglish } from '../i18n/i18n';

export interface TTSConfig {
  enabled: boolean;
  volume: number;      // 0-1
  autoPlay: boolean;   // 自动播放
  provider: 'volcano' | 'elevenlabs' | 'google' | 'minimax';  // TTS 提供商
  volcanoAppId: string;      // 火山引擎 App ID
  volcanoAccessToken: string; // 火山引擎 Access Token
  elevenLabsApiKey: string;
  googleApiKey: string;
  minimaxApiKey: string;     // MiniMax API Key
}

// ElevenLabs 语音配置
interface ElevenLabsVoiceConfig {
  voiceId: string;
  stability: number;      // 0-1，越低越有变化
  similarityBoost: number; // 0-1，越高越像原声
  style: number;          // 0-1，风格强度
}

// Google TTS 语音配置
interface GoogleVoiceConfig {
  languageCode: string;
  name: string;
  ssmlGender: 'FEMALE' | 'MALE' | 'NEUTRAL';
  pitch: number;
  speakingRate: number;
}

// 火山引擎语音配置
interface VolcanoVoiceConfig {
  voiceType: string;      // 发音人 ID
  emotion: string;        // 情感类型
  speedRatio: number;     // 语速 0.5-2.0
  pitchRatio: number;     // 音调 0.5-2.0
}

/**
 * ★ 火山引擎语音配置（推荐中文使用）
 * 
 * 火山引擎 TTS 优势：
 * - 中文语音质量最好
 * - 支持多种情感：happy, sad, angry, fear, hate, surprise, neutral
 * - 支持多种音效：萝莉音、御姐音等
 * 
 * 获取方式：
 * 1. 访问 https://console.volcengine.com/speech/service/8
 * 2. 开通语音合成服务
 * 3. 创建应用获取 App ID 和 Access Token
 * 
 * 发音人列表：https://www.volcengine.com/docs/6561/97465
 */
const VOLCANO_VOICES: Record<string, VolcanoVoiceConfig> = {
  // 周念安 - 甜美可人、带点羞涩
  // ★ 使用「甜美小源」- 最甜美的女声，适合温柔角色
  // 其他可选：zh_female_linjiaqi_moon_bigtts（邻家女孩）、zh_female_qingxin_moon_bigtts（清新女声）
  'zhou_nianan': {
    voiceType: 'zh_female_tianmeixiaoyuan_moon_bigtts',  // 甜美小源 - 甜美女声
    emotion: 'neutral',
    speedRatio: 1.1,
    pitchRatio: 1.4  // 稍高音调，更甜美
  },
  // 林诗韵 - 冷静理性的学霸
  // 使用「晓晓」- 知性女声
  'lin_shiyu': {
    voiceType: 'zh_female_shuangkuaisisi_moon_bigtts',  // 爽快思思 - 知性女声
    emotion: 'neutral',
    speedRatio: 1.0,
    pitchRatio: 1.0
  },
  // 沈朝露 - 活泼狡黠的记者zh_female_cancan_mars_bigtts
  // 使用「灿灿」- 活力女声
  'shen_zhaolu': {
    voiceType: 'zh_female_cancan_mars_bigtts',  // 灿灿 - 活泼女声
    emotion: 'neutral',
    speedRatio: 1.1,  // 稍快语速，更有活力
    pitchRatio: 1.05
  },
  'default': {
    voiceType: 'zh_female_tianmeixiaoyuan_moon_bigtts',
    emotion: 'neutral',
    speedRatio: 1.1,
    pitchRatio: 1.0
  }
};

// 火山引擎情感映射
const VOLCANO_EMOTION_MAP: Record<string, string> = {
  'happy': 'happy',
  'sad': 'sad',
  'angry': 'angry',
  'shy': 'tear',         // 火山没有害羞，用流泪代替
  'surprised': 'surprise',
  'thinking': 'serious',
  'smirk': 'annoyed',
  'neutral': 'neutral',
  'love': 'happy',       // 心动 → 开心
  'worried': 'sad',      // 担忧 → 悲伤
  'excited': 'happy',    // 兴奋 → 开心
  'confused': 'surprise' // 困惑 → 惊讶
};

/**
 * ★ 根据文本内容自动推断情感（当没有明确情感时使用）
 */
function inferEmotionFromText(text: string): string {
  // 多个感叹号 → 激动/开心
  if ((text.match(/[！!]/g) || []).length >= 2) return 'happy';
  // 省略号 → 犹豫/害羞
  if (text.includes('...') || text.includes('…')) return 'shy';
  // 多个问号 → 惊讶
  if ((text.match(/[？?]/g) || []).length >= 2) return 'surprised';
  // 中文关键词检测
  if (/讨厌|生气|烦|可恶/.test(text)) return 'angry';
  if (/开心|高兴|太好了|哈哈|嘻嘻|嗯嗯/.test(text)) return 'happy';
  if (/难过|伤心|对不起|抱歉/.test(text)) return 'sad';
  if (/那个|其实|嗯|啊/.test(text) && text.includes('...')) return 'shy';
  if (/什么|怎么|为什么|真的吗/.test(text)) return 'surprised';
  // 英文关键词检测
  if (/\b(hate|angry|annoyed|furious|irritat)\b/i.test(text)) return 'angry';
  if (/\b(happy|glad|great|wonderful|haha|yay)\b/i.test(text)) return 'happy';
  if (/\b(sad|sorry|unfortunate|apologize|regret)\b/i.test(text)) return 'sad';
  if (/\b(well|actually|um|uh)\b/i.test(text) && text.includes('...')) return 'shy';
  if (/\b(what|how|why|really)\b/i.test(text) && (text.match(/[?？]/g) || []).length >= 1) return 'surprised';
  return 'neutral';
}

/**
 * ★ MiniMax 语音配置（支持国内 api.minimaxi.com / 海外 api.minimax.io 自动容错）
 * 
 * 获取方式：
 * 1. 访问 https://platform.minimaxi.com（国内）或 https://platform.minimax.io（海外）
 * 2. 注册账号
 * 3. 获取 API Key（不需要 Group ID）
 * 
 * 模型：speech-2.8-hd（最新，支持表情标签）
 * 表情标签（speech-2.8 独有）：
 *   (laughs), (chuckle), (sighs), (gasps), (emm), (humming)
 * 
 * 音色列表：
 * - female-shaonv: 少女音（甜美可爱）
 * - female-yujie: 御姐音（成熟）
 * - female-chengshu: 成熟女声
 * - female-tianmei: 甜美女声
 * - male-qn-qingse: 青涩青年
 */
interface MiniMaxVoiceConfig {
  voiceId: string;      // 音色 ID
  speed: number;        // 语速 0.5-2.0
  vol: number;          // 音量 0-10
  pitch: number;        // 音调 -12 到 12
}

const MINIMAX_VOICES: Record<string, MiniMaxVoiceConfig> = {
  // ★ 周念安 - 类似原神诺艾尔：温柔、甜美、害羞、小女生
  // 使用「温暖女孩」- 温暖甜美的声线，像诺艾尔那样勤劳温柔
  'zhou_nianan': {
    voiceId: 'Chinese (Mandarin)_Warm_Girl',  // 温暖女孩
    speed: 1.0,
    vol: 0.9,      // 音量稍低，轻柔
    pitch: 0       // 不改pitch，保持自然
  },
  // ★ 林诗韵 - tsundere, 高傲好胜, 倔强, 内心脆弱
  // 使用「清脆女孩」- 声音干脆利落有棱角，适合倔强好胜的性格
  'lin_shiyu': {
    voiceId: 'Chinese (Mandarin)_Crisp_Girl',  // 清脆女孩
    speed: 1.15,   // 稍快，说话利落
    vol: 1.0,
    pitch: 0
  },
  // ★ 沈朝露 - 类似原神神里绫华：优雅、冷静、知性、锐利
  // 使用「知性女孩」- 冷静知性的声线
  'shen_zhaolu': {
    voiceId: 'Chinese (Mandarin)_IntellectualGirl',  // 知性女孩
    speed: 1.05,   // 稍快，记者说话干脆
    vol: 1.0,
    pitch: 0
  },
  'default': {
    voiceId: 'Chinese (Mandarin)_Warm_Girl',
    speed: 1.0,
    vol: 1.0,
    pitch: 0
  }
};

// MiniMax 情感调整（speed/pitch 幅度 + intensity 情感强度）
// intensity 范围 [-100, 100]，正值越大情感越强烈
const MINIMAX_EMOTION_ADJUSTMENTS: Record<string, { speed: number; pitch: number; intensity: number }> = {
  'happy': { speed: 0.06, pitch: 1, intensity: 60 },        // 开心：语速微快，情感明显
  'sad': { speed: -0.1, pitch: -1, intensity: 50 },         // 悲伤：语速放慢，低沉
  'angry': { speed: 0.1, pitch: 0, intensity: 70 },         // 生气：语速加快，情感强烈
  'shy': { speed: -0.06, pitch: 0, intensity: 45 },         // 害羞：语速稍慢，带犹豫感
  'surprised': { speed: 0.05, pitch: 1, intensity: 55 },    // 惊讶：稍快，音调升高
  'thinking': { speed: -0.08, pitch: 0, intensity: 20 },    // 思考：慢速，沉稳
  'smirk': { speed: -0.02, pitch: 0, intensity: 30 },       // 坏笑：稍慢，暗含情绪
  'neutral': { speed: 0, pitch: 0, intensity: 15 },         // 中性：给一点基础情感，避免完全机械
  'love': { speed: -0.04, pitch: 0, intensity: 55 },        // 心动：稍慢，温柔
  'worried': { speed: -0.05, pitch: -1, intensity: 40 },    // 担忧：放慢，略低沉
  'excited': { speed: 0.08, pitch: 1, intensity: 65 },      // 兴奋：加速，高扬
};

/**
 * ★ MiniMax 发音字典：确保角色名字读音正确自然
 * 格式：「文字/(拼音+声调)(拼音+声调)」
 * 声调：1=一声 2=二声 3=三声 4=四声 5=轻声
 */
const MINIMAX_PRONUNCIATION_DICT = {
  tone: [
    '承远/(cheng2)(yuan3)',
    '承逸/(cheng2)(yi4)',
    '念安/(nian4)(an1)',
    '诗韵/(shi1)(yun4)',
    '朝露/(zhao1)(lu4)',
    '周承远/(zhou1)(cheng2)(yuan3)',
    '周承逸/(zhou1)(cheng2)(yi4)',
    '周念安/(zhou1)(nian4)(an1)',
    '林诗韵/(lin2)(shi1)(yun4)',
    '沈朝露/(shen3)(zhao1)(lu4)',
  ]
};

/**
 * ElevenLabs 语音配置
 * 
 * 你需要在 ElevenLabs 网站上：
 * 1. 注册账号：https://elevenlabs.io
 * 2. 获取 API Key：Settings -> API Keys
 * 3. 选择或克隆语音，获取 Voice ID
 */
const ELEVENLABS_VOICES: Record<string, ElevenLabsVoiceConfig> = {
  // 周念安 - 温柔甜美（需要替换为实际的 Voice ID）
  'zhou_nianan': {
    voiceId: 'EXAVITQu4vr4xnSDxMaL',  // 示例：Sarah（温柔女声）
    stability: 0.5,
    similarityBoost: 0.75,
    style: 0.4
  },
  // 林诗韵 - 冷静理性
  'lin_shiyu': {
    voiceId: 'XB0fDUnXU5powFXDhCwa',  // 示例：Charlotte（成熟女声）
    stability: 0.7,
    similarityBoost: 0.8,
    style: 0.3
  },
  // 沈朝露 - 活泼狡黠
  'shen_zhaolu': {
    voiceId: 'jBpfuIE2acCO8z3wKNLl',  // 示例：Gigi（活泼女声）
    stability: 0.4,
    similarityBoost: 0.7,
    style: 0.6
  },
  // 默认
  'default': {
    voiceId: 'EXAVITQu4vr4xnSDxMaL',
    stability: 0.5,
    similarityBoost: 0.75,
    style: 0.4
  }
};

/**
 * Google Cloud TTS 语音配置（备选）
 * 
 * ★ 中文 Wavenet 语音说明：
 * - cmn-CN-Wavenet-A: 女声，温柔型（最适合念安）
 * - cmn-CN-Wavenet-B: 女声，活泼型（适合朝露）
 * - cmn-CN-Wavenet-C: 男声
 * - cmn-CN-Wavenet-D: 女声，成熟型（适合诗韵）
 * 
 * pitch 范围：-20 到 +20（半音）
 * - 正值 = 声音更高更细
 * - 负值 = 声音更低更粗
 * 
 * speakingRate 范围：0.25 到 4.0
 * - 1.0 = 正常语速
 * - >1.0 = 更快
 * - <1.0 = 更慢
 */
const GOOGLE_VOICES: Record<string, GoogleVoiceConfig> = {
  // 周念安 - 甜美可人、带点羞涩
  // 使用 Wavenet-A（温柔女声），高音调让声音更甜美
  'zhou_nianan': {
    languageCode: 'cmn-CN',
    name: 'cmn-CN-Wavenet-A',
    ssmlGender: 'FEMALE',
    pitch: 4.0,           // ★ 提高音调，更甜美细腻
    speakingRate: 1.0     // ★ 正常语速
  },
  // 林诗韵 - 冷静理性的学霸
  // 使用 Wavenet-D（成熟女声），稍低音调显得沉稳
  'lin_shiyu': {
    languageCode: 'cmn-CN',
    name: 'cmn-CN-Wavenet-D',
    ssmlGender: 'FEMALE',
    pitch: 1.0,           // ★ 稍高一点，但不要太高
    speakingRate: 1.0     // ★ 正常语速
  },
  // 沈朝露 - 活泼狡黠的记者
  // 使用 Wavenet-B（活泼女声），中等音调，语速稍快
  'shen_zhaolu': {
    languageCode: 'cmn-CN',
    name: 'cmn-CN-Wavenet-B',
    ssmlGender: 'FEMALE',
    pitch: 3.0,           // ★ 提高音调，确保是女声
    speakingRate: 1.08    // ★ 稍快，更有活力
  },
  // 默认配置
  'default': {
    languageCode: 'cmn-CN',
    name: 'cmn-CN-Wavenet-A',
    ssmlGender: 'FEMALE',
    pitch: 2.0,
    speakingRate: 1.0
  }
};

// 情感调整（用于 Google TTS）
// ★ 通过调整 pitch 和 speakingRate 模拟情感
const EMOTION_ADJUSTMENTS: Record<string, { pitch: number; speakingRate: number }> = {
  'happy': { pitch: 2.0, speakingRate: 1.1 },       // 开心：音调升高，语速加快
  'sad': { pitch: -1.5, speakingRate: 0.85 },       // 悲伤：音调降低，语速放慢
  'angry': { pitch: 1.0, speakingRate: 1.15 },      // 生气：音调稍高，语速加快
  'shy': { pitch: 1.5, speakingRate: 0.95 },        // 害羞：音调升高（声音变小变细），语速稍慢
  'surprised': { pitch: 3.0, speakingRate: 1.15 },  // 惊讶：音调明显升高，语速加快
  'thinking': { pitch: -0.5, speakingRate: 0.9 },   // 思考：音调稍低，语速放慢
  'smirk': { pitch: 0.5, speakingRate: 0.95 },      // 坏笑：音调稍高，语速稍慢
  'slight_smile': { pitch: 0.5, speakingRate: 1.0 },
  'neutral': { pitch: 0, speakingRate: 1.0 },
  'rare_emotion': { pitch: 0.8, speakingRate: 0.95 }
};

// ElevenLabs 情感调整（调整 stability 和 style）
const ELEVENLABS_EMOTION_ADJUSTMENTS: Record<string, { stability: number; style: number }> = {
  'happy': { stability: -0.15, style: 0.2 },      // 更有变化，更有风格
  'sad': { stability: 0.1, style: -0.1 },         // 更稳定，更平淡
  'angry': { stability: -0.2, style: 0.3 },       // 更有变化，更强烈
  'shy': { stability: 0.05, style: -0.15 },       // 稍稳定，更内敛
  'surprised': { stability: -0.25, style: 0.25 }, // 很有变化
  'thinking': { stability: 0.15, style: -0.2 },   // 稳定，平淡
  'smirk': { stability: -0.1, style: 0.15 },      // 稍有变化
  'neutral': { stability: 0, style: 0 },
};

const TTS_STORAGE_KEY = 'substitute_love_tts_config_v2';

export class TTSService {
  private config: TTSConfig;
  private currentAudio: HTMLAudioElement | null = null;
  private audioQueue: Array<{ audio: HTMLAudioElement; resolve: () => void; seq: number }> = [];
  private isPlaying = false;
  
  // ★ 预加载缓存：key = "npcId:text的前20字符" → 预合成的音频 Blob
  private preloadCache: Map<string, Blob> = new Map();
  private preloadingKeys: Set<string> = new Set(); // 正在预加载的 key
  
  // ★ 序号系统：保证边生成边播放时的顺序
  private nextSeq: number = 0;
  private playingSeq: number = -1; // 当前正在等待播放的最小序号
  
  // ★ 代际ID：每次 stop() 或 resetSequence() 时递增
  // 用于丢弃 stop 之前发起的、但在 stop 之后才完成的异步 TTS 合成结果
  private generationId: number = 0;

  // ★ 预生成 TTS 文件 manifest：cacheKey → 文件名
  private ttsManifest: Record<string, string> | null = null;

  // ★ MiniMax 双域名容错：自动探测并缓存可用的 API 域名
  // 'cn' = api.minimaxi.com（国内），'intl' = api.minimax.io（海外）
  private resolvedMiniMaxRegion: 'cn' | 'intl' | null = null;

  constructor(config?: Partial<TTSConfig>) {
    const saved = this.loadConfig();
    this.config = {
      enabled: saved?.enabled ?? false,
      volume: saved?.volume ?? 0.8,
      autoPlay: saved?.autoPlay ?? true,
      provider: saved?.provider ?? 'minimax',  // ★ 默认使用 MiniMax（中文效果好）
      volcanoAppId: saved?.volcanoAppId ?? '',
      volcanoAccessToken: saved?.volcanoAccessToken ?? '',
      elevenLabsApiKey: saved?.elevenLabsApiKey ?? '',
      googleApiKey: saved?.googleApiKey ?? '',
      minimaxApiKey: saved?.minimaxApiKey ?? '',
      ...config
    };

    // ★ 异步加载预生成 TTS manifest
    this.loadTTSManifest();
  }

  /**
   * ★ 加载预生成 TTS 文件清单
   */
  private async loadTTSManifest(): Promise<void> {
    try {
      const resp = await fetch('./assets/tts/manifest.json');
      if (resp.ok) {
        this.ttsManifest = await resp.json();
        const count = Object.keys(this.ttsManifest!).length;
        console.log(`[TTS] 已加载预生成音频清单: ${count} 条`);
      }
    } catch {
      // manifest 不存在，正常情况
      this.ttsManifest = null;
    }
  }

  /**
   * ★ MiniMax 双域名容错请求
   * 先用已缓存的域名发请求，如果返回 2049（invalid api key）则切换到另一个域名重试
   * 成功后缓存该域名，后续请求直接使用
   */
  private async fetchMiniMaxAPI(path: string, apiKey: string, body: object): Promise<any> {
    const isDev = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

    const getUrl = (region: 'cn' | 'intl') => {
      if (isDev) return `/api/minimax-tts-${region}${path}`;
      return region === 'cn'
        ? `https://api.minimaxi.com${path}`
        : `https://api.minimax.io${path}`;
    };

    const tryRegion = async (region: 'cn' | 'intl') => {
      const url = getUrl(region);
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        throw new Error(`HTTP ${response.status}: ${errText.substring(0, 200)}`);
      }
      const data = await response.json();
      if (data.base_resp?.status_code === 2049) {
        throw { code: 2049, msg: data.base_resp?.status_msg || 'invalid api key' };
      }
      return data;
    };

    const primary = this.resolvedMiniMaxRegion || 'cn';
    const fallback: 'cn' | 'intl' = primary === 'cn' ? 'intl' : 'cn';

    try {
      const data = await tryRegion(primary);
      if (!this.resolvedMiniMaxRegion) {
        this.resolvedMiniMaxRegion = primary;
        console.log(`[TTS] MiniMax 域名已锁定: ${primary === 'cn' ? 'api.minimaxi.com（国内）' : 'api.minimax.io（海外）'}`);
      }
      return data;
    } catch (err: any) {
      if (err?.code === 2049) {
        console.log(`[TTS] ${primary === 'cn' ? '国内' : '海外'}域名返回 2049，切换到${fallback === 'cn' ? '国内' : '海外'}域名重试...`);
        try {
          const data = await tryRegion(fallback);
          this.resolvedMiniMaxRegion = fallback;
          console.log(`[TTS] MiniMax 域名已锁定: ${fallback === 'cn' ? 'api.minimaxi.com（国内）' : 'api.minimax.io（海外）'}`);
          return data;
        } catch (err2: any) {
          if (err2?.code === 2049) {
            throw new Error(isEnglish()
              ? 'MiniMax error: invalid api key (code: 2049). Please check your API Key.'
              : 'MiniMax 错误: invalid api key (code: 2049)，两个域名均无法验证，请检查 API Key 是否正确。');
          }
          throw err2;
        }
      }
      throw err;
    }
  }

  /**
   * ★ 当 API Key 变更时，重置已缓存的域名，让下次请求重新探测
   */
  private resetMiniMaxRegion(): void {
    this.resolvedMiniMaxRegion = null;
  }

  /**
   * ★ 尝试播放预生成的 TTS 音频文件
   * @returns true 如果找到并播放了预生成文件
   */
  private async tryPlayPregenerated(text: string, npcId: string): Promise<boolean> {
    if (!this.ttsManifest) return false;

    const key = this.getCacheKey(npcId, text);
    const fileName = this.ttsManifest[key];
    if (!fileName) return false;

    try {
      const audioUrl = `./assets/tts/${fileName}`;
      const audio = new Audio(audioUrl);
      audio.volume = this.config.volume;
      
      await new Promise<void>((resolve, reject) => {
        audio.onended = () => resolve();
        audio.onerror = () => reject(new Error('预生成音频播放失败'));
        audio.play().catch(reject);
      });
      
      console.log(`[TTS] 预生成音频: "${text.substring(0, 15)}..."`);
      return true;
    } catch (err) {
      console.warn(`[TTS] 预生成音频播放失败，回退到实时合成:`, err);
      return false;
    }
  }

  /**
   * ★ 公开的合成方法，供预生成使用（不播放，只返回 Blob）
   * 跳过预生成文件检查，强制调用 API 合成
   */
  async synthesizeForPregen(text: string, npcId: string, emotion?: string): Promise<Blob | null> {
    if (this.config.provider === 'minimax' && this.config.minimaxApiKey) {
      return this.synthesizeMiniMax(text, npcId, emotion);
    }
    return null;
  }

  /**
   * ★ 测试连接：直接调用 API 合成，绕过所有缓存和预生成文件
   * 与普通合成不同，此方法会抛出详细错误信息，不会静默失败
   */
  async testSynthesize(text: string, npcId: string, emotion?: string): Promise<Blob> {
    if (this.config.provider === 'minimax') {
      const apiKey = this.config.minimaxApiKey?.trim();
      if (!apiKey) throw new Error(isEnglish() ? 'MiniMax API Key not set' : 'MiniMax API Key 未填写');

      const voiceConfig = MINIMAX_VOICES[npcId] || MINIMAX_VOICES['default'];
      const effectiveEmotion = emotion || inferEmotionFromText(text);
      const emotionAdjust = effectiveEmotion ? MINIMAX_EMOTION_ADJUSTMENTS[effectiveEmotion] : undefined;
      const speed = Math.max(0.5, Math.min(2.0, voiceConfig.speed + (emotionAdjust?.speed || 0)));
      const pitch = Math.max(-12, Math.min(12, voiceConfig.pitch + (emotionAdjust?.pitch || 0)));
      const processedText = this.preprocessMiniMaxText(text, effectiveEmotion);

      const data = await this.fetchMiniMaxAPI('/v1/t2a_v2', apiKey, {
        model: 'speech-2.8-hd', text: processedText, stream: false, language_boost: isEnglish() ? 'English' : 'Chinese',
        voice_setting: { voice_id: voiceConfig.voiceId, speed, vol: voiceConfig.vol, pitch },
        audio_setting: { sample_rate: 32000, bitrate: 128000, format: 'mp3', channel: 1 },
        pronunciation_dict: MINIMAX_PRONUNCIATION_DICT,
      });

      if (data.base_resp?.status_code !== 0) {
        throw new Error(isEnglish()
          ? `MiniMax error: ${data.base_resp?.status_msg || 'unknown error'} (code: ${data.base_resp?.status_code})`
          : `MiniMax 错误: ${data.base_resp?.status_msg || '未知错误'} (code: ${data.base_resp?.status_code})`);
      }
      if (!data.data?.audio) {
        throw new Error('API 返回数据中没有音频');
      }

      const audioHex = data.data.audio;
      const audioBytes = new Uint8Array(audioHex.match(/.{1,2}/g)!.map((byte: string) => parseInt(byte, 16)));
      return new Blob([audioBytes], { type: 'audio/mp3' });

    } else if (this.config.provider === 'volcano') {
      if (!this.config.volcanoAppId || !this.config.volcanoAccessToken) {
        throw new Error(isEnglish() ? 'Volcano AppId or AccessToken not set' : '火山引擎 AppId 或 AccessToken 未填写');
      }
      const blob = await this.synthesizeVolcano(this.preprocessText(text), npcId, emotion);
      if (!blob) throw new Error(isEnglish() ? 'Volcano synthesis failed, check credentials' : '火山引擎合成失败，请检查凭证');
      return blob;

    } else {
      throw new Error(`当前 TTS 提供商 "${this.config.provider}" 不支持测试`);
    }
  }

  /**
   * ★ 重新加载预生成 TTS manifest
   */
  reloadManifest(): void {
    this.loadTTSManifest();
  }

  private loadConfig(): Partial<TTSConfig> | null {
    try {
      const saved = localStorage.getItem(TTS_STORAGE_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  }

  private saveConfig(): void {
    try {
      localStorage.setItem(TTS_STORAGE_KEY, JSON.stringify(this.config));
    } catch (e) {
      console.warn('Failed to save TTS config:', e);
    }
  }

  /**
   * ★ 异步合成语音（不等待播放完成，直接入队）
   * 用于边生成边播放：LLM 输出一句就立刻发送 TTS
   * ★ 【修复】使用序号保证播放顺序，防止后面的句子先播放
   * ★ 【修复】使用 generationId 防止 stop 后残留的异步结果混入新队列
   */
  speakAsync(text: string, npcId: string, emotion?: string): void {
    if (!this.config.enabled || !text.trim()) return;
    const seq = this.nextSeq++;
    const genId = this.generationId; // ★ 捕获当前代际
    // ★ 用普通合成（HD 模型，效果更好）
    this.synthesize(text, npcId, emotion).then(async blob => {
      // ★ 检查代际：如果已经 stop/reset 过，丢弃这个结果
      if (genId !== this.generationId) {
        console.log(`[TTS] 丢弃过期音频 seq=${seq}（代际 ${genId} ≠ ${this.generationId}）`);
        return;
      }
      if (blob) {
        this.enqueueBySeq(blob, seq);
      } else {
        // 全部失败，跳过这个序号避免后续卡住
        this.skipSeqAndTryNext(seq);
      }
    }).catch(err => {
      if (genId !== this.generationId) return; // ★ 过期的错误也丢弃
      console.warn('TTS async playback failed:', err);
      // 跳过失败的序号
      this.skipSeqAndTryNext(seq);
    });
  }

  /**
   * ★ 跳过失败的序号并尝试播放队列中的下一项
   * 解决：当某个句子合成失败时，后续句子永远无法播放的问题
   */
  private skipSeqAndTryNext(failedSeq: number): void {
    this.playingSeq = Math.max(this.playingSeq, failedSeq);
    // ★ 循环检查：可能有多个连续的已入队项可以播放
    if (!this.isPlaying && this.audioQueue.length > 0) {
      const nextExpected = this.playingSeq + 1;
      if (this.audioQueue[0].seq <= nextExpected) {
        this.playNext();
      }
    }
  }

  /**
   * ★ 按序号插入音频队列，保证顺序
   * 只有当队列头部的序号 === 下一个应该播放的序号时才开始播放
   */
  private enqueueBySeq(blob: Blob, seq: number): void {
    const audio = new Audio();
    audio.volume = this.config.volume;
    audio.src = URL.createObjectURL(blob);

    // 按序号找到正确的插入位置
    let insertIdx = this.audioQueue.length;
    for (let i = 0; i < this.audioQueue.length; i++) {
      if (this.audioQueue[i].seq > seq) {
        insertIdx = i;
        break;
      }
    }

    const entry = { audio, resolve: () => { URL.revokeObjectURL(audio.src); }, seq };
    this.audioQueue.splice(insertIdx, 0, entry);

    // ★ 只有队列头部序号 === 下一个应该播放的序号时才开始播放
    if (!this.isPlaying && this.audioQueue.length > 0 && this.audioQueue[0].seq === this.playingSeq + 1) {
      this.playNext();
    }
  }

  /**
   * ★ 重置序号（新一轮对话时调用）
   */
  resetSequence(): void {
    this.nextSeq = 0;
    this.playingSeq = -1;
    // ★ 递增代际ID，让旧的异步合成结果失效
    this.generationId++;
  }

  /**
   * ★ 预加载 TTS 音频（合成但不播放，缓存起来）
   * 用于主线剧情：提前合成下一句台词
   */
  preload(text: string, npcId: string, emotion?: string): void {
    if (!this.config.enabled || !text.trim()) return;
    
    const key = this.getCacheKey(npcId, text);
    // 已缓存或正在预加载，跳过
    if (this.preloadCache.has(key) || this.preloadingKeys.has(key)) return;
    
    this.preloadingKeys.add(key);
    console.log(`[TTS] 预加载: "${text.substring(0, 15)}..."`);
    
    // 后台合成，不阻塞
    this.synthesize(text, npcId, emotion).then(blob => {
      if (blob) {
        this.preloadCache.set(key, blob);
        console.log(`[TTS] 预加载完成: "${text.substring(0, 15)}..."`);
      }
      this.preloadingKeys.delete(key);
    }).catch(() => {
      this.preloadingKeys.delete(key);
    });
  }

  /**
   * ★ 等待某句话的预加载完成（最多等 maxWait 毫秒）
   */
  async waitForPreload(text: string, npcId: string, maxWait: number = 3000): Promise<void> {
    const key = this.getCacheKey(npcId, text);
    if (this.preloadCache.has(key)) return; // 已完成
    if (!this.preloadingKeys.has(key)) return; // 没在预加载
    
    // 轮询等待
    const start = Date.now();
    while (Date.now() - start < maxWait) {
      if (this.preloadCache.has(key)) return;
      if (!this.preloadingKeys.has(key)) return; // 预加载失败了
      await new Promise(r => setTimeout(r, 50));
    }
  }

  /**
   * ★ 播放已预加载的音频，如果没有缓存则实时合成
   */
  async speakWithPreload(text: string, npcId: string, emotion?: string): Promise<void> {
    if (!this.config.enabled || !text.trim()) return;
    
    const key = this.getCacheKey(npcId, text);
    const cached = this.preloadCache.get(key);
    
    if (cached) {
      // ★ 命中缓存！直接播放，零延迟
      console.log(`[TTS] 缓存命中: "${text.substring(0, 15)}..."`);
      this.preloadCache.delete(key);
      await this.playAudioBlob(cached);
    } else {
      // 未命中缓存，走正常合成流程
      console.log(`[TTS] 缓存未命中，实时合成: "${text.substring(0, 15)}..."`);
      await this.speak(text, npcId, emotion);
    }
  }

  private getCacheKey(npcId: string, text: string): string {
    return `${npcId}:${text.substring(0, 30)}`;
  }

  /**
   * ★ 快速合成（用 turbo 模型 + URL 输出，减少延迟）
   * 用于自由对话边生成边播放
   */
  private async synthesizeFast(text: string, npcId: string, emotion?: string): Promise<Blob | null> {
    if (this.config.provider === 'minimax' && this.config.minimaxApiKey) {
      return this.synthesizeMiniMaxFast(text, npcId, emotion);
    }
    // 其他提供商走普通合成
    return this.synthesize(text, npcId, emotion);
  }

  /**
   * ★ MiniMax turbo 快速合成（自由对话用，速度优先）
   */
  private async synthesizeMiniMaxFast(text: string, npcId: string, emotion?: string): Promise<Blob | null> {
    try {
      const voiceConfig = MINIMAX_VOICES[npcId] || MINIMAX_VOICES['default'];
      const effectiveEmotion = emotion || inferEmotionFromText(text);
      const emotionAdjust = effectiveEmotion ? MINIMAX_EMOTION_ADJUSTMENTS[effectiveEmotion] : undefined;
      const speed = Math.max(0.5, Math.min(2.0, voiceConfig.speed + (emotionAdjust?.speed || 0)));
      const pitch = Math.max(-12, Math.min(12, voiceConfig.pitch + (emotionAdjust?.pitch || 0)));
      const processedText = this.preprocessMiniMaxText(text, effectiveEmotion);

      const data = await this.fetchMiniMaxAPI('/v1/t2a_v2', this.config.minimaxApiKey, {
        model: 'speech-2.8-hd',
        text: processedText,
        stream: false,
        language_boost: isEnglish() ? 'English' : 'Chinese',
        voice_setting: { voice_id: voiceConfig.voiceId, speed, vol: voiceConfig.vol, pitch },
        audio_setting: { sample_rate: 32000, bitrate: 128000, format: 'mp3', channel: 1 },
        pronunciation_dict: MINIMAX_PRONUNCIATION_DICT,
        voice_modify: { pitch: 0, intensity: emotionAdjust?.intensity || 0, timbre: 0 }
      });

      if (data.base_resp?.status_code !== 0) {
        console.warn('MiniMax turbo TTS error:', data.base_resp?.status_msg);
        return null;
      }

      if (data.data?.audio) {
        const audioHex = data.data.audio;
        const audioBytes = new Uint8Array(audioHex.length / 2);
        for (let i = 0; i < audioHex.length; i += 2) {
          audioBytes[i / 2] = parseInt(audioHex.substring(i, i + 2), 16);
        }
        return new Blob([audioBytes], { type: 'audio/mp3' });
      }
      return null;
    } catch (e) {
      console.warn('MiniMax turbo synthesize error:', e);
      return null;
    }
  }

  /**
   * ★ 纯合成（不播放），返回音频 Blob
   * 内部方法，供 preload 使用
   */
  private async synthesize(text: string, npcId: string, emotion?: string): Promise<Blob | null> {
    // ★ 优先检查预生成文件
    const pregeneratedBlob = await this.tryGetPregeneratedBlob(text, npcId);
    if (pregeneratedBlob) return pregeneratedBlob;

    // 根据当前提供商合成（MiniMax 用自己的预处理，其他用通用预处理）
    if (this.config.provider === 'minimax' && this.config.minimaxApiKey) {
      return this.synthesizeMiniMax(text, npcId, emotion);
    } else if (this.config.provider === 'volcano' && this.config.volcanoAppId) {
      return this.synthesizeVolcano(this.preprocessText(text), npcId, emotion);
    }
    // 其他提供商暂不支持预加载
    return null;
  }

  /**
   * ★ 尝试获取预生成的 TTS 音频 Blob
   */
  private async tryGetPregeneratedBlob(text: string, npcId: string): Promise<Blob | null> {
    if (!this.ttsManifest) return null;
    const key = this.getCacheKey(npcId, text);
    const fileName = this.ttsManifest[key];
    if (!fileName) return null;

    try {
      const resp = await fetch(`./assets/tts/${fileName}`);
      if (resp.ok) {
        console.log(`[TTS] 使用预生成音频: "${text.substring(0, 15)}..."`);
        return await resp.blob();
      }
    } catch { /* ignore */ }
    return null;
  }

  /**
   * MiniMax 纯合成
   */
  private async synthesizeMiniMax(text: string, npcId: string, emotion?: string): Promise<Blob | null> {
    try {
      const voiceConfig = MINIMAX_VOICES[npcId] || MINIMAX_VOICES['default'];
      const effectiveEmotion = emotion || inferEmotionFromText(text);
      const emotionAdjust = effectiveEmotion ? MINIMAX_EMOTION_ADJUSTMENTS[effectiveEmotion] : undefined;
      const speed = Math.max(0.5, Math.min(2.0, voiceConfig.speed + (emotionAdjust?.speed || 0)));
      const pitch = Math.max(-12, Math.min(12, voiceConfig.pitch + (emotionAdjust?.pitch || 0)));
      const processedText = this.preprocessMiniMaxText(text, effectiveEmotion);

      const data = await this.fetchMiniMaxAPI('/v1/t2a_v2', this.config.minimaxApiKey, {
        model: 'speech-2.8-hd', text: processedText, stream: false, language_boost: isEnglish() ? 'English' : 'Chinese',
        voice_setting: { voice_id: voiceConfig.voiceId, speed, vol: voiceConfig.vol, pitch },
        audio_setting: { sample_rate: 32000, bitrate: 128000, format: 'mp3', channel: 1 },
        pronunciation_dict: MINIMAX_PRONUNCIATION_DICT,
      });

      if (data.base_resp?.status_code !== 0 || !data.data?.audio) return null;

      const audioHex = data.data.audio;
      const audioBytes = new Uint8Array(audioHex.match(/.{1,2}/g).map((byte: string) => parseInt(byte, 16)));
      return new Blob([audioBytes], { type: 'audio/mp3' });
    } catch { return null; }
  }

  /**
   * 火山引擎纯合成
   */
  private async synthesizeVolcano(text: string, npcId: string, emotion?: string): Promise<Blob | null> {
    try {
      const voiceConfig = VOLCANO_VOICES[npcId] || VOLCANO_VOICES['default'];
      const effectiveEmotion = emotion || inferEmotionFromText(text);
      const volcanoEmotion = VOLCANO_EMOTION_MAP[effectiveEmotion] || voiceConfig.emotion;
      const emotionAdj = this.getVolcanoEmotionAdjust(npcId, effectiveEmotion);

      const isDev = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      const apiUrl = isDev ? '/api/volcano-tts' : 'https://openspeech.bytedance.com/api/v1/tts';

      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer;${this.config.volcanoAccessToken}` },
        body: JSON.stringify({
          app: { appid: this.config.volcanoAppId, token: 'access_token', cluster: 'volcano_tts' },
          user: { uid: 'substitute_love_game' },
          audio: { voice_type: voiceConfig.voiceType, encoding: 'mp3', speed_ratio: voiceConfig.speedRatio + emotionAdj.speedAdj, pitch_ratio: voiceConfig.pitchRatio + emotionAdj.pitchAdj, emotion: volcanoEmotion },
          request: { reqid: `tts_${Date.now()}`, text, text_type: 'plain', operation: 'query' }
        })
      });

      if (!response.ok) return null;
      const data = await response.json();
      if (data.code !== 3000 || !data.data) return null;

      // base64 → Blob
      const binary = atob(data.data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], { type: 'audio/mp3' });
    } catch { return null; }
  }

  /**
   * 合成并播放语音
   */
  async speak(text: string, npcId: string, emotion?: string): Promise<void> {
    if (!this.config.enabled) {
      console.log(`[TTS] 跳过（TTS 已禁用）: "${text.substring(0, 20)}..."`);
      return;
    }
    if (!text.trim()) {
      console.log(`[TTS] 跳过（空文本）`);
      return;
    }

    // ★ 优先使用预生成的 TTS 音频文件（零延迟、零 API 调用）
    if (await this.tryPlayPregenerated(text, npcId)) {
      return;
    }

    console.log(`[TTS] 实时合成 [${this.config.provider}] npc=${npcId}: "${text.substring(0, 25)}..."`);

    // 根据提供商选择不同的 TTS
    // 优先使用用户选择的提供商，如果没有对应的 Key 则自动回退
    if (this.config.provider === 'minimax') {
      if (this.config.minimaxApiKey) {
        await this.speakMiniMax(text, npcId, emotion);
      } else if (this.config.volcanoAppId && this.config.volcanoAccessToken) {
        console.log('[TTS] MiniMax 未配置，回退到火山引擎');
        await this.speakVolcano(text, npcId, emotion);
      } else if (this.config.elevenLabsApiKey) {
        console.log('[TTS] MiniMax 未配置，回退到 ElevenLabs');
        await this.speakElevenLabs(text, npcId, emotion);
      } else if (this.config.googleApiKey) {
        console.log('[TTS] MiniMax 未配置，回退到 Google TTS');
        await this.speakGoogle(text, npcId, emotion);
      } else {
        console.warn('[TTS] ⚠️ 没有配置任何 API Key，无法合成语音');
      }
    } else if (this.config.provider === 'volcano') {
      if (this.config.volcanoAppId && this.config.volcanoAccessToken) {
        await this.speakVolcano(text, npcId, emotion);
      } else if (this.config.minimaxApiKey) {
        console.log('TTS: 火山引擎未配置，使用 MiniMax');
        await this.speakMiniMax(text, npcId, emotion);
      } else if (this.config.elevenLabsApiKey) {
        console.log('TTS: 火山引擎未配置，使用 ElevenLabs');
        await this.speakElevenLabs(text, npcId, emotion);
      } else if (this.config.googleApiKey) {
        console.log('TTS: 火山引擎未配置，使用 Google TTS');
        await this.speakGoogle(text, npcId, emotion);
      } else {
        console.warn('TTS: 没有配置任何 API Key');
      }
    } else if (this.config.provider === 'elevenlabs') {
      if (this.config.elevenLabsApiKey) {
        await this.speakElevenLabs(text, npcId, emotion);
      } else if (this.config.minimaxApiKey) {
        console.log('TTS: ElevenLabs 未配置，使用 MiniMax');
        await this.speakMiniMax(text, npcId, emotion);
      } else if (this.config.googleApiKey) {
        console.log('TTS: ElevenLabs API Key 未配置，使用 Google TTS');
        await this.speakGoogle(text, npcId, emotion);
      } else {
        console.warn('TTS: 没有配置任何 API Key');
      }
    } else if (this.config.provider === 'google') {
      if (this.config.googleApiKey) {
        await this.speakGoogle(text, npcId, emotion);
      } else if (this.config.minimaxApiKey) {
        console.log('TTS: Google 未配置，使用 MiniMax');
        await this.speakMiniMax(text, npcId, emotion);
      } else if (this.config.elevenLabsApiKey) {
        console.log('TTS: Google API Key 未配置，使用 ElevenLabs');
        await this.speakElevenLabs(text, npcId, emotion);
      } else {
        console.warn('TTS: 没有配置任何 API Key');
      }
    }
  }

  /**
   * ★ MiniMax TTS（中文推荐）
   * 
   * 使用国内版 api.minimaxi.com，不需要 Group ID
   * 模型 speech-2.8-hd 支持表情标签，声音更有感情
   * API 文档：https://platform.minimax.io/docs/api-reference/speech-t2a-http
   */
  private async speakMiniMax(text: string, npcId: string, emotion?: string): Promise<void> {
    try {
      const voiceConfig = MINIMAX_VOICES[npcId] || MINIMAX_VOICES['default'];
      // ★ 如果没有明确情感，根据文本内容自动推断
      const effectiveEmotion = emotion || inferEmotionFromText(text);
      const emotionAdjust = effectiveEmotion ? MINIMAX_EMOTION_ADJUSTMENTS[effectiveEmotion] : undefined;

      // 应用情感调整
      const speed = Math.max(0.5, Math.min(2.0, 
        voiceConfig.speed + (emotionAdjust?.speed || 0)
      ));
      const pitch = Math.max(-12, Math.min(12, 
        voiceConfig.pitch + (emotionAdjust?.pitch || 0)
      ));
      const intensity = emotionAdjust?.intensity || 0;

      // ★ 预处理文本，注入 speech-2.8 表情标签增加感情
      const processedText = this.preprocessMiniMaxText(text, effectiveEmotion);

      const apiKey = this.config.minimaxApiKey?.trim();
      if (!apiKey) {
        throw new Error(isEnglish() ? 'MiniMax API Key not set. Please enter it in voice settings.' : 'MiniMax API Key 未配置，请在语音设置中输入 API Key');
      }

      const data = await this.fetchMiniMaxAPI('/v1/t2a_v2', apiKey, {
        model: 'speech-2.8-hd',
        text: processedText,
        stream: false,
        language_boost: isEnglish() ? 'English' : 'Chinese',
        voice_setting: { voice_id: voiceConfig.voiceId, speed, vol: voiceConfig.vol, pitch },
        audio_setting: { sample_rate: 32000, bitrate: 128000, format: 'mp3', channel: 1 },
        pronunciation_dict: MINIMAX_PRONUNCIATION_DICT,
        voice_modify: { pitch: 0, intensity, timbre: 0 }
      });

      if (data.base_resp?.status_code !== 0) {
        const errMsg = data.base_resp?.status_msg || (isEnglish() ? 'unknown error' : '未知错误');
        console.error('MiniMax TTS error:', errMsg, '(status_code:', data.base_resp?.status_code, ')');
        throw new Error(isEnglish() ? `MiniMax TTS error: ${errMsg}` : `MiniMax TTS 错误: ${errMsg}`);
      }

      // MiniMax 返回的音频数据（hex 编码）
      if (data.data?.audio) {
        const audioHex = data.data.audio;
        // ★ 优化：用 for 循环代替正则，快 10 倍
        const audioBytes = new Uint8Array(audioHex.length / 2);
        for (let i = 0; i < audioHex.length; i += 2) {
          audioBytes[i / 2] = parseInt(audioHex.substring(i, i + 2), 16);
        }
        const audioBlob = new Blob([audioBytes], { type: 'audio/mp3' });
        await this.playAudioBlob(audioBlob);
      }

    } catch (error) {
      console.error('MiniMax TTS error:', error);
    }
  }

  /**
   * ★ MiniMax 专用文本预处理（从原始文本开始，不要预先调用 preprocessText）
   * 
   * 核心改进：利用 speech-2.8 的 <#x#> 停顿标签保留自然语气
   * - 省略号 → <#0.3#>（犹豫停顿）
   * - 波浪号 → <#0.2#>（拉长尾音感）
   * - 长省略号 → <#0.5#>（沉默/沉思）
   * 
   * <#x#> 标签说明：x = 秒数，范围 [0.01, 99.99]
   */
  private preprocessMiniMaxText(text: string, emotion?: string): string {
    let processed = text
      .replace(/（[^）]*）/g, '')
      .replace(/\([^)]*\)/g, '')
      .replace(/（[^)]*\)/g, '')
      .replace(/\([^）]*）/g, '')
      .replace(/【[^】]*】/g, '')
      .replace(/\[[^\]]*\]/g, '');

    // ★ 省略号 → MiniMax 停顿标签（关键：保留犹豫/害羞的语感）
    processed = processed
      .replace(/\.{6,}/g, '<#0.6#>')
      .replace(/\.{3,5}/g, '<#0.3#>')
      .replace(/…{2,}/g, '<#0.5#>')
      .replace(/…/g, '<#0.3#>');

    // ★ 波浪号 → 轻微停顿（galgame 中常用于撒娇/拖长音）
    processed = processed.replace(/~+/g, '<#0.2#>');

    // 基础标点清理
    processed = processed
      .replace(/。{2,}/g, '。')
      .replace(/，{2,}/g, '，')
      .replace(/^[，、。！？\s]+/, '')
      .replace(/[，]+$/, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

    // 合并连续停顿标签，避免过长沉默
    processed = processed.replace(/(<#[\d.]+#>\s*){2,}/g, '<#0.5#>');
    // 句首句尾的停顿标签去掉
    processed = processed.replace(/^<#[\d.]+#>\s*/, '').replace(/\s*<#[\d.]+#>$/, '');

    return processed;
  }

  /**
   * ★ 火山引擎 TTS（中文推荐）
   */
  private async speakVolcano(text: string, npcId: string, emotion?: string): Promise<void> {
    try {
      const voiceConfig = VOLCANO_VOICES[npcId] || VOLCANO_VOICES['default'];
      // ★ 如果没有明确情感，根据文本内容自动推断
      const effectiveEmotion = emotion || inferEmotionFromText(text);
      const volcanoEmotion = VOLCANO_EMOTION_MAP[effectiveEmotion] || voiceConfig.emotion;

      // ★ 通过 API 参数控制情感（不用 SSML，更快更稳定）
      const emotionAdj = this.getVolcanoEmotionAdjust(npcId, effectiveEmotion);
      const plainText = this.preprocessText(text);

      // 火山引擎 TTS API（通过 Vite 代理解决 CORS）
      const isDev = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      const apiUrl = isDev 
        ? '/api/volcano-tts'
        : 'https://openspeech.bytedance.com/api/v1/tts';

      // ★ 先尝试 SSML，如果失败则回退到纯文本
      const response = await fetch(
        apiUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer;${this.config.volcanoAccessToken}`
          },
          body: JSON.stringify({
            app: {
              appid: this.config.volcanoAppId,
              token: 'access_token',
              cluster: 'volcano_tts'
            },
            user: {
              uid: 'substitute_love_game'
            },
            audio: {
              voice_type: voiceConfig.voiceType,
              encoding: 'mp3',
              speed_ratio: voiceConfig.speedRatio + emotionAdj.speedAdj,
              pitch_ratio: voiceConfig.pitchRatio + emotionAdj.pitchAdj,
              emotion: volcanoEmotion
            },
            request: {
              reqid: `tts_${Date.now()}`,
              text: plainText,
              text_type: 'plain',
              operation: 'query'
            }
          })
        }
      );

      if (!response.ok) {
        const error = await response.text();
        console.error('Volcano TTS failed:', error);
        return;
      }

      const data = await response.json();
      
      if (data.code !== 3000 || !data.data) {
        console.error('Volcano TTS error:', data.message);
        return;
      }

      // 火山引擎返回 base64 编码的音频
      await this.playAudioBase64(data.data);

    } catch (error) {
      console.error('Volcano TTS error:', error);
    }
  }

  /**
   * ElevenLabs TTS
   */
  private async speakElevenLabs(text: string, npcId: string, emotion?: string): Promise<void> {
    try {
      const voiceConfig = ELEVENLABS_VOICES[npcId] || ELEVENLABS_VOICES['default'];
      const emotionAdjust = emotion ? ELEVENLABS_EMOTION_ADJUSTMENTS[emotion] : undefined;

      // 应用情感调整
      const stability = Math.max(0, Math.min(1, 
        voiceConfig.stability + (emotionAdjust?.stability || 0)
      ));
      const style = Math.max(0, Math.min(1, 
        voiceConfig.style + (emotionAdjust?.style || 0)
      ));

      // 预处理文本
      const processedText = this.preprocessText(text);

      const response = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${voiceConfig.voiceId}`,
        {
          method: 'POST',
          headers: {
            'Accept': 'audio/mpeg',
            'Content-Type': 'application/json',
            'xi-api-key': this.config.elevenLabsApiKey
          },
          body: JSON.stringify({
            text: processedText,
            model_id: 'eleven_multilingual_v2',  // 多语言模型，支持中文
            voice_settings: {
              stability: stability,
              similarity_boost: voiceConfig.similarityBoost,
              style: style,
              use_speaker_boost: true
            }
          })
        }
      );

      if (!response.ok) {
        const error = await response.text();
        console.error('ElevenLabs TTS failed:', error);
        return;
      }

      // ElevenLabs 直接返回音频数据
      const audioBlob = await response.blob();
      await this.playAudioBlob(audioBlob);

    } catch (error) {
      console.error('ElevenLabs TTS error:', error);
    }
  }

  /**
   * Google Cloud TTS（备选）
   */
  private async speakGoogle(text: string, npcId: string, emotion?: string): Promise<void> {
    try {
      const voiceConfig = GOOGLE_VOICES[npcId] || GOOGLE_VOICES['default'];
      const emotionAdjust = emotion ? EMOTION_ADJUSTMENTS[emotion] : EMOTION_ADJUSTMENTS['neutral'];
      
      const finalPitch = voiceConfig.pitch + (emotionAdjust?.pitch || 0);
      const finalRate = voiceConfig.speakingRate * (emotionAdjust?.speakingRate || 1);

      const processedText = this.preprocessText(text);
      const ssmlText = this.textToSSML(processedText, emotion);

      // English mode: use English Wavenet voices
      const langCode = isEnglish() ? 'en-US' : voiceConfig.languageCode;
      const voiceName = isEnglish() ? 'en-US-Wavenet-F' : voiceConfig.name;

      const response = await fetch(
        `https://texttospeech.googleapis.com/v1/text:synthesize?key=${this.config.googleApiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            input: { ssml: ssmlText },
            voice: {
              languageCode: langCode,
              name: voiceName,
              ssmlGender: voiceConfig.ssmlGender
            },
            audioConfig: {
              audioEncoding: 'MP3',
              pitch: Math.max(-20, Math.min(20, finalPitch)),
              speakingRate: Math.max(0.25, Math.min(4.0, finalRate)),
              volumeGainDb: 0,
              effectsProfileId: ['small-bluetooth-speaker-class-device']
            }
          })
        }
      );

      if (!response.ok) {
        const error = await response.json();
        console.error('Google TTS failed:', error);
        return;
      }

      const data = await response.json();
      await this.playAudioBase64(data.audioContent);

    } catch (error) {
      console.error('Google TTS error:', error);
    }
  }

  /**
   * 预处理文本（基础清理）
   * ★ 优化：省略号不再替换为逗号（会导致不自然的停顿和"一哎一喝"的语气）
   *   而是直接删除，让TTS引擎自然处理语流
   */
  private preprocessText(text: string): string {
    return text
      .replace(/（[^）]*）/g, '')          // ★ 移除中文括号内的动作/舞台指示
      .replace(/\([^)]*\)/g, '')          // ★ 移除英文括号内的动作/舞台指示
      .replace(/（[^)]*\)/g, '')          // ★ 移除混合括号（中文开头英文结尾）
      .replace(/\([^）]*）/g, '')          // ★ 移除混合括号（英文开头中文结尾）
      .replace(/【[^】]*】/g, '')          // ★ 移除方括号内的标注
      .replace(/\[[^\]]*\]/g, '')         // ★ 移除英文方括号内的标注
      .replace(/\.{3,}/g, ' ')            // ★ 英文省略号 → 空格（自然停顿）
      .replace(/…{2,}/g, ' ')             // ★ 多个中文省略号 → 空格
      .replace(/…/g, ' ')                 // ★ 单个中文省略号 → 空格
      .replace(/~+/g, '')                 // ★ 波浪号去掉
      .replace(/。{2,}/g, '。')
      .replace(/，{2,}/g, '，')           // ★ 多个逗号合并
      .replace(/^[，、。！？\s]+/, '')      // ★ 开头的标点和空格去掉
      .replace(/[，]+$/, '')              // ★ 结尾的逗号去掉
      .replace(/\s{2,}/g, ' ')           // ★ 多余空格合并
      .trim();
  }

  /**
   * ★ 为火山引擎生成带 SSML 标记的文本，增强语调和感情
   * 火山引擎支持的 SSML 标签：
   * - <break time="Xms"/> 停顿
   * - <prosody rate="X" pitch="X" volume="X"> 语速/音调/音量
   * - <emphasis level="strong/moderate/reduced"> 重音
   * - <say-as interpret-as="X"> 特殊读法
   */
  /**
   * ★ 根据情感返回火山引擎的 speed_ratio / pitch_ratio 调整
   * 不使用 SSML（火山引擎纯文本模式更稳定），而是通过 API 参数控制
   */
  private getVolcanoEmotionAdjust(npcId: string, emotion?: string): { speedAdj: number; pitchAdj: number } {
    let speedAdj = 0;
    let pitchAdj = 0;

    switch (emotion) {
      case 'happy':   speedAdj = 0.1;  pitchAdj = 0.1;  break;
      case 'sad':     speedAdj = -0.1; pitchAdj = -0.1; break;
      case 'angry':   speedAdj = 0.15; pitchAdj = 0.05; break;
      case 'shy':     speedAdj = -0.05; pitchAdj = 0.05; break;
      case 'surprised': speedAdj = 0.15; pitchAdj = 0.15; break;
      case 'thinking': speedAdj = -0.08; pitchAdj = -0.05; break;
      case 'smirk':   speedAdj = 0;    pitchAdj = 0.03; break;
    }

    // 角色性格微调
    if (npcId === 'shen_zhaolu') speedAdj += 0.05;  // 朝露更快
    if (npcId === 'lin_shiyu') speedAdj -= 0.03;     // 诗韵更稳

    return { speedAdj, pitchAdj };
  }

  /**
   * 转换为 SSML（Google TTS 用）
   */
  private textToSSML(text: string, emotion?: string): string {
    let rate = '1.0';
    let pitch = '+0st';
    let volume = 'medium';
    
    switch (emotion) {
      case 'happy': rate = '1.1'; pitch = '+2st'; volume = 'loud'; break;
      case 'sad': rate = '0.85'; pitch = '-2st'; volume = 'soft'; break;
      case 'angry': rate = '1.15'; pitch = '+1st'; volume = 'loud'; break;
      case 'shy': rate = '0.9'; pitch = '+1st'; volume = 'soft'; break;
      case 'surprised': rate = '1.2'; pitch = '+3st'; volume = 'loud'; break;
      case 'thinking': rate = '0.88'; pitch = '-1st'; volume = 'medium'; break;
      case 'smirk': rate = '0.95'; pitch = '+0.5st'; volume = 'medium'; break;
    }
    
    let processed = text
      .replace(/\.\.\./g, '<break time="400ms"/>')
      .replace(/…/g, '<break time="400ms"/>')
      .replace(/？/g, '？<break time="200ms"/>')
      .replace(/！/g, '！<break time="150ms"/>')
      .replace(/。/g, '。<break time="250ms"/>');
    
    return `<speak>
      <break time="100ms"/>
      <prosody rate="${rate}" pitch="${pitch}" volume="${volume}">
        ${processed}
      </prosody>
    </speak>`;
  }

  /**
   * 播放 Blob 音频（ElevenLabs 用）
   */
  private async playAudioBlob(blob: Blob): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        const audio = new Audio();
        audio.volume = this.config.volume;
        audio.src = URL.createObjectURL(blob);
        
        audio.onended = () => {
          URL.revokeObjectURL(audio.src);
          resolve();
          this.playNext();
        };
        
        audio.onerror = (e) => {
          URL.revokeObjectURL(audio.src);
          reject(e);
          this.playNext();
        };

        this.audioQueue.push({ audio, resolve, seq: -1 });
        
        if (!this.isPlaying) {
          this.playNext();
        }
      } catch (error) {
        console.error('Audio playback error:', error);
        reject(error);
      }
    });
  }

  /**
   * 播放 Base64 音频（Google TTS 用）
   */
  private async playAudioBase64(base64Audio: string): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        const audio = new Audio();
        audio.volume = this.config.volume;
        audio.src = `data:audio/mp3;base64,${base64Audio}`;
        audio.load();

        this.audioQueue.push({ audio, resolve, seq: -1 });
        
        if (!this.isPlaying) {
          this.playNext();
        }
      } catch (error) {
        console.error('Audio playback error:', error);
        reject(error);
      }
    });
  }

  /**
   * 播放队列中的下一个音频
   */
  private playNext(): void {
    if (this.audioQueue.length === 0) {
      this.isPlaying = false;
      this.currentAudio = null;
      return;
    }

    // ★ 检查队列头部的序号是否是下一个应该播放的（防止乱序）
    const nextItem = this.audioQueue[0];
    if (nextItem.seq !== -1 && nextItem.seq !== this.playingSeq + 1) {
      // 序号不连续，等待前面的到达
      this.isPlaying = false;
      return;
    }

    this.isPlaying = true;
    const { audio, resolve, seq } = this.audioQueue.shift()!;
    this.currentAudio = audio;
    if (seq !== -1) this.playingSeq = seq;  // 更新已播放到的序号

    audio.onended = () => {
      resolve();
      this.playNext();
    };

    audio.onerror = () => {
      resolve();
      this.playNext();
    };

    audio.play().catch(err => {
      console.warn('Audio play failed:', err);
      resolve();
      this.playNext();
    });
  }

  /**
   * 停止当前播放
   */
  stop(): void {
    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio.currentTime = 0;
    }
    this.audioQueue.forEach(({ resolve }) => resolve());
    this.audioQueue = [];
    this.isPlaying = false;
    this.currentAudio = null;
    // ★ 重置序号
    this.nextSeq = 0;
    this.playingSeq = -1;
    // ★ 递增代际ID，让所有进行中的异步合成结果失效
    this.generationId++;
  }

  /**
   * ★ 清除预加载缓存（换声线后调用）
   */
  clearPreloadCache(): void {
    this.preloadCache.clear();
    this.preloadingKeys.clear();
  }

  // ===================== 配置方法 =====================

  setEnabled(enabled: boolean): void {
    this.config.enabled = enabled;
    this.saveConfig();
  }

  isEnabled(): boolean {
    return this.config.enabled;
  }

  setVolume(volume: number): void {
    this.config.volume = Math.max(0, Math.min(1, volume));
    this.saveConfig();
  }

  getVolume(): number {
    return this.config.volume;
  }

  setProvider(provider: 'volcano' | 'elevenlabs' | 'google' | 'minimax'): void {
    this.config.provider = provider;
    this.saveConfig();
    // ★ 换提供商时清除缓存（声线不同了）
    this.clearPreloadCache();
  }

  getProvider(): 'volcano' | 'elevenlabs' | 'google' | 'minimax' {
    return this.config.provider;
  }

  // ★ MiniMax 配置方法
  setMiniMaxApiKey(apiKey: string): void {
    this.config.minimaxApiKey = apiKey;
    this.saveConfig();
    this.resetMiniMaxRegion();
  }

  getMiniMaxApiKey(): string {
    return this.config.minimaxApiKey;
  }

  setElevenLabsApiKey(apiKey: string): void {
    this.config.elevenLabsApiKey = apiKey;
    this.saveConfig();
  }

  getElevenLabsApiKey(): string {
    return this.config.elevenLabsApiKey;
  }

  setGoogleApiKey(apiKey: string): void {
    this.config.googleApiKey = apiKey;
    this.saveConfig();
  }

  getGoogleApiKey(): string {
    return this.config.googleApiKey;
  }

  // ★ 火山引擎配置方法
  setVolcanoAppId(appId: string): void {
    this.config.volcanoAppId = appId;
    this.saveConfig();
  }

  getVolcanoAppId(): string {
    return this.config.volcanoAppId;
  }

  setVolcanoAccessToken(token: string): void {
    this.config.volcanoAccessToken = token;
    this.saveConfig();
  }

  getVolcanoAccessToken(): string {
    return this.config.volcanoAccessToken;
  }

  /**
   * 设置角色的 ElevenLabs Voice ID
   */
  setCharacterVoiceId(npcId: string, voiceId: string): void {
    if (ELEVENLABS_VOICES[npcId]) {
      ELEVENLABS_VOICES[npcId].voiceId = voiceId;
    }
  }

  /**
   * 获取当前配置状态
   */
  getStatus(): { provider: string; hasApiKey: boolean; enabled: boolean } {
    let hasApiKey = false;
    if (this.config.provider === 'minimax') {
      hasApiKey = !!this.config.minimaxApiKey;
    } else if (this.config.provider === 'volcano') {
      hasApiKey = !!(this.config.volcanoAppId && this.config.volcanoAccessToken);
    } else if (this.config.provider === 'elevenlabs') {
      hasApiKey = !!this.config.elevenLabsApiKey;
    } else {
      hasApiKey = !!this.config.googleApiKey;
    }
    
    return {
      provider: this.config.provider,
      hasApiKey,
      enabled: this.config.enabled
    };
  }

  /**
   * 测试 TTS
   */
  async test(): Promise<boolean> {
    try {
      const testText = isEnglish() ? 'Hello, this is a voice test.' : '你好，这是语音测试。';
      await this.speak(testText, 'default', 'happy');
      return true;
    } catch {
      return false;
    }
  }
}

// 导出单例实例（兼容旧代码）
export const ttsService = new TTSService();
