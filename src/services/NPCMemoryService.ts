/**
 * NPCMemoryService - NPC 三层记忆系统
 * 
 * 三层结构：
 * 1. 对话窗口 (Dialogue Window) - 最近的原始对话，用于即时上下文
 * 2. 事件记忆 (Events) - 压缩后的对话摘要，带向量嵌入
 * 3. 长期印象 (Reflections) - 角色对玩家的认知和印象
 */

import { embeddingService, cosineSimilarity } from './EmbeddingService';
import { tData, isEnglish } from '../i18n/i18n';

// 导入初始记忆数据
import zhouNiananMemory from '../../memories/zhou_nianan.json';
import linShiyuMemory from '../../memories/lin_shiyu.json';
import shenZhaoluMemory from '../../memories/shen_zhaolu.json';

// ============ 类型定义 ============

export interface Dialogue {
  id: string;
  role: 'player' | 'npc';
  speaker: string;
  text: string;
  timestamp: number;
  day: number;
  location?: string;
}

export interface DialogueWindow {
  id: string;
  dialogues: Dialogue[];
  createdAt: number | null;
  closedAt?: number;
  compressedToEventId?: string;
}

export interface MemoryEvent {
  id: string;
  summary: string;
  importance: number; // 0-1
  day: number;
  location?: string;
  emotionalImpact?: string;
  tags: string[];
  embedding?: number[];
  sourceWindowId?: string;
}

export interface Reflection {
  id: string;
  summary: string;
  confidence: number; // 0-1
  createdAt: string;
  sourceEventIds: string[];
  embedding?: number[];
}

export interface DialoguePatterns {
  称呼: string;
  语气: string;
  口癖: string[];
  表达方式: string;
  敏感话题: string[];
  [key: string]: any;
}

// ★ 角色对玩家行为的偏好
export interface PlayerBehaviorPreferences {
  喜欢的行为: string[];
  讨厌的行为: string[];
  情感触发: {
    好感度上升: string;
    好感度下降: string;
    特别开心: string;
    特别难过: string;
  };
  [key: string]: any;
}

// ★ 相册记忆类型
type I18nText = string | { zh: string; en: string };

export interface AlbumMemory {
  id: string;
  title: I18nText;
  preview: I18nText;           // 锁定时显示的预览文字
  fullText: I18nText;          // 完整的记忆内容
  unlockCondition: {
    type: 'affinity' | 'event' | 'day';
    value: number | string;
  };
  category: string;          // 分类：childhood, promise, love, heartbreak, secret 等
  emotionalTone: I18nText;     // 情感基调
  cg: string | null;         // 关联的 CG 图片
  relatedEventIds: string[]; // 关联的事件 ID
}

export interface NPCMemoryData {
  npcId: string;
  profile: {
    name: I18nText;
    relationship: I18nText;
    knownSince: I18nText;
    currentStatus: I18nText;
    howSheCallsHim: I18nText;
  };
  albumMemories?: AlbumMemory[]; // ★ 相册记忆
  reflections: Reflection[];
  events: MemoryEvent[];
  dialoguePatterns: DialoguePatterns;
  playerBehaviorPreferences?: PlayerBehaviorPreferences; // ★ 角色对玩家行为的偏好
  currentDialogueWindow: DialogueWindow;
}

export interface MemoryContext {
  reflections: string[];              // 全部印象（背景+游戏中）
  backstoryReflections: string[];     // ★ 背景故事印象（入学前的）
  gameReflections: string[];          // ★ 游戏中形成的新印象（每日反思）
  relevantEvents: string[];           // 相关事件
  recentDialogues: string[];          // 最近对话
  dialoguePatterns: DialoguePatterns; // 对话模式
}

// ============ 配置 ============

const CONFIG = {
  DIALOGUE_WINDOW_SIZE: 30,      // 对话窗口最大容量
  MAX_EVENTS: 500,               // 最大事件数
  MAX_REFLECTIONS: 100,          // 最大印象数
  MIN_SIMILARITY: 0.3,           // 最小相似度阈值
  MAX_CONTEXT_EVENTS: 5,         // 上下文中最多包含的事件数
  MAX_CONTEXT_REFLECTIONS: 3,    // （已废弃，现在全部输出）上下文中最多包含的印象数
  MAX_CONTEXT_DIALOGUES: 60,     // ★ 上下文中最多包含的对话数（从8增加到60，避免NPC忘记说过的话）
};

// ============ NPCMemoryService ============

export class NPCMemoryService {
  private memories: Map<string, NPCMemoryData> = new Map();
  private dialogueIdCounter = 0;
  private eventIdCounter = 0;
  // ★ 记录每个NPC的对话窗口已压缩到哪个位置（index）
  //   压缩只复制数据生成事件，不动原始窗口
  private compressedUpTo: Map<string, number> = new Map();

  constructor() {
    this.loadInitialMemories();
  }

  /**
   * 加载初始记忆数据
   * 注意：必须深拷贝，否则多个存档会共享同一个对象引用
   */
  private loadInitialMemories(): void {
    const initialData = [
      zhouNiananMemory,
      linShiyuMemory,
      shenZhaoluMemory,
    ] as unknown as NPCMemoryData[];

    // 清空现有记忆
    this.memories.clear();

    for (const data of initialData) {
      // ★ 深拷贝，确保每个存档有独立的记忆副本
      const clonedData = JSON.parse(JSON.stringify(data)) as NPCMemoryData;
      
      // 确保有对话窗口
      if (!clonedData.currentDialogueWindow) {
        clonedData.currentDialogueWindow = {
          id: `win_${clonedData.npcId}_current`,
          dialogues: [],
          createdAt: null,
        };
      }
      this.memories.set(clonedData.npcId, clonedData);
    }

    console.log(`✅ 已加载 ${this.memories.size} 个角色的初始记忆`);
  }

  /**
   * 获取角色记忆数据
   */
  getMemory(npcId: string): NPCMemoryData | undefined {
    return this.memories.get(npcId);
  }

  /**
   * 添加对话到当前窗口
   */
  addDialogue(
    npcId: string,
    role: 'player' | 'npc',
    speaker: string,
    text: string,
    day: number,
    location?: string
  ): void {
    const memory = this.memories.get(npcId);
    if (!memory) return;

    const dialogue: Dialogue = {
      id: `dlg_${++this.dialogueIdCounter}`,
      role,
      speaker,
      text,
      timestamp: Date.now(),
      day,
      location,
    };

    // 初始化窗口创建时间
    if (!memory.currentDialogueWindow.createdAt) {
      memory.currentDialogueWindow.createdAt = Date.now();
    }

    memory.currentDialogueWindow.dialogues.push(dialogue);

    // ★ 检查未压缩的对话数量是否达到阈值
    const compressedIdx = this.compressedUpTo.get(npcId) || 0;
    const uncompressedCount = memory.currentDialogueWindow.dialogues.length - compressedIdx;
    if (uncompressedCount >= CONFIG.DIALOGUE_WINDOW_SIZE) {
      this.compressDialogueWindow(npcId);
    }

    // ★ 窗口总量过大时，裁剪最早的已压缩对话（保留上下文窗口大小）
    const maxWindowSize = CONFIG.MAX_CONTEXT_DIALOGUES + CONFIG.DIALOGUE_WINDOW_SIZE;
    if (memory.currentDialogueWindow.dialogues.length > maxWindowSize) {
      const trimCount = memory.currentDialogueWindow.dialogues.length - maxWindowSize;
      memory.currentDialogueWindow.dialogues.splice(0, trimCount);
      // 同步调整压缩指针
      const oldIdx = this.compressedUpTo.get(npcId) || 0;
      this.compressedUpTo.set(npcId, Math.max(0, oldIdx - trimCount));
    }
  }

  /**
   * 压缩对话窗口为事件
   * ★ 【核心原则】只复制数据去压缩，绝不修改原始对话窗口
   *   原始窗口始终保持完整的滑动窗口，getContextForLLM 随时能拿到最近对话
   */
  private async compressDialogueWindow(npcId: string): Promise<void> {
    const memory = this.memories.get(npcId);
    if (!memory) return;

    const dialogues = memory.currentDialogueWindow.dialogues;
    const compressedIdx = this.compressedUpTo.get(npcId) || 0;

    // 取出未压缩的部分（只读复制，不动原数组）
    const toCompress = dialogues.slice(compressedIdx);
    if (toCompress.length === 0) return;

    // 生成摘要
    const lastFive = toCompress.slice(-5);
    const npcName = tData(memory.profile.name);
    const snippets = lastFive.map(d => d.text.slice(0, 20)).join(isEnglish() ? '; ' : '；');
    const summary = isEnglish()
      ? `Conversation with ${npcName}: ${snippets}`
      : `与${npcName}的对话：${snippets}`;

    // 计算重要性
    const importance = this.calculateImportance(toCompress);

    // 生成向量嵌入
    const embedding = await embeddingService.embed(summary);

    // 创建事件
    const event: MemoryEvent = {
      id: `evt_${npcId}_${++this.eventIdCounter}`,
      summary,
      importance,
      day: toCompress[toCompress.length - 1]?.day || 0,
      tags: ['dialogue', 'compressed'],
      embedding,
      sourceWindowId: memory.currentDialogueWindow.id,
    };

    memory.events.push(event);

    // 限制事件数量
    if (memory.events.length > CONFIG.MAX_EVENTS) {
      memory.events.sort((a, b) => b.importance - a.importance);
      memory.events = memory.events.slice(0, CONFIG.MAX_EVENTS);
    }

    // ★ 只移动指针，不动原始窗口
    this.compressedUpTo.set(npcId, dialogues.length);

    console.log(`📦 已压缩 ${npcId} 的 ${toCompress.length} 条对话为事件（窗口保持 ${dialogues.length} 条不变）: ${event.id}`);
  }

  /**
   * 计算对话的重要性
   */
  private calculateImportance(dialogues: Dialogue[]): number {
    let importance = 0.5;

    for (const d of dialogues) {
      const text = d.text.toLowerCase();
      
      // 关键词加分
      if (text.includes('喜欢') || text.includes('爱')) importance += 0.1;
      if (text.includes('讨厌') || text.includes('恨')) importance += 0.1;
      if (text.includes('秘密') || text.includes('真相')) importance += 0.15;
      if (text.includes('承诺') || text.includes('约定')) importance += 0.1;
      if (text.includes('对不起') || text.includes('谢谢')) importance += 0.05;
      if (text.includes('哭') || text.includes('泪')) importance += 0.1;
      if (text.includes('告白') || text.includes('表白')) importance += 0.2;
    }

    return Math.min(1, importance);
  }

  /**
   * 添加事件记忆（用于剧情事件）
   */
  async addEvent(
    npcId: string,
    summary: string,
    importance: number,
    day: number,
    tags: string[] = [],
    location?: string,
    emotionalImpact?: string
  ): Promise<void> {
    const memory = this.memories.get(npcId);
    if (!memory) return;

    const embedding = await embeddingService.embed(summary);

    const event: MemoryEvent = {
      id: `evt_${npcId}_${++this.eventIdCounter}`,
      summary,
      importance,
      day,
      location,
      emotionalImpact,
      tags,
      embedding,
    };

    memory.events.push(event);

    // 限制事件数量
    if (memory.events.length > CONFIG.MAX_EVENTS) {
      memory.events.sort((a, b) => b.importance - a.importance);
      memory.events = memory.events.slice(0, CONFIG.MAX_EVENTS);
    }
  }

  /**
   * 添加长期印象
   */
  async addReflection(
    npcId: string,
    summary: string,
    confidence: number,
    sourceEventIds: string[] = []
  ): Promise<void> {
    const memory = this.memories.get(npcId);
    if (!memory) return;

    const embedding = await embeddingService.embed(summary);

    const reflection: Reflection = {
      id: `ref_${npcId}_${Date.now()}`,
      summary,
      confidence,
      createdAt: new Date().toISOString(),
      sourceEventIds,
      embedding,
    };

    memory.reflections.push(reflection);

    // 限制印象数量
    if (memory.reflections.length > CONFIG.MAX_REFLECTIONS) {
      memory.reflections.sort((a, b) => b.confidence - a.confidence);
      memory.reflections = memory.reflections.slice(0, CONFIG.MAX_REFLECTIONS);
    }
  }

  /**
   * 获取 LLM 上下文（核心方法）
   * 根据当前对话内容，检索相关记忆，构建上下文
   */
  async getContextForLLM(
    npcId: string,
    currentQuery: string,
    currentDay: number
  ): Promise<MemoryContext> {
    const memory = this.memories.get(npcId);
    if (!memory) {
      return {
        reflections: [],
        backstoryReflections: [],
        gameReflections: [],
        relevantEvents: [],
        recentDialogues: [],
        dialoguePatterns: {} as DialoguePatterns,
      };
    }

    // 1. 获取长期印象（★ 全部输出，不再截断为 top3）
    //    背景故事反思在前，游戏中的反思按时间排序在后
    const backstoryRefs = memory.reflections
      .filter(r => r.createdAt === 'backstory')
      .map(r => tData(r.summary));
    const gameRefs = memory.reflections
      .filter(r => r.createdAt !== 'backstory')
      .map(r => tData(r.summary));
    const reflections = [...backstoryRefs, ...gameRefs];

    // 2. 搜索相关事件
    let relevantEvents: string[] = [];
    
    // 辅助函数：将 day 转换为友好的时间描述
    const formatEventTime = (day: number): string => {
      if (isEnglish()) {
        if (day <= -3000) return 'childhood';
        if (day <= -1500) return 'elementary school';
        if (day <= -700) return 'middle school';
        if (day <= -365) return 'start of high school';
        if (day <= -180) return 'last year';
        if (day <= -30) return 'last month';
        if (day <= -7) return 'last week';
        if (day <= -1) return 'a few days ago';
        if (day === 0) return 'before today';
        return `Day ${day}`;
      }
      if (day <= -3000) return '小时候';
      if (day <= -1500) return '小学时';
      if (day <= -700) return '初中时';
      if (day <= -365) return '高一刚入学时';
      if (day <= -180) return '去年';
      if (day <= -30) return '上个月';
      if (day <= -7) return '上周';
      if (day <= -1) return '前几天';
      if (day === 0) return '今天之前';
      return `第${day}天`; // 游戏中的事件
    };
    
    if (memory.events.length > 0) {
      // 使用语义搜索找相关事件
      const searchResults = await embeddingService.searchSimilar(
        currentQuery,
        memory.events.map(e => ({ ...e, text: tData(e.summary) })),
        CONFIG.MAX_CONTEXT_EVENTS,
        CONFIG.MIN_SIMILARITY
      );

      // 如果语义搜索结果不够，补充最近的重要事件
      const semanticEventIds = new Set(searchResults.map(r => r.item.id));
      const recentImportantEvents = memory.events
        .filter(e => !semanticEventIds.has(e.id))
        .sort((a, b) => {
          // 按时间和重要性综合排序
          const recencyA = 1 / (currentDay - a.day + 1);
          const recencyB = 1 / (currentDay - b.day + 1);
          return (b.importance * 0.6 + recencyB * 0.4) - (a.importance * 0.6 + recencyA * 0.4);
        })
        .slice(0, CONFIG.MAX_CONTEXT_EVENTS - searchResults.length);

      relevantEvents = [
        ...searchResults.map(r => {
          const e = r.item as MemoryEvent;
          const timeStr = formatEventTime(e.day);
          return `[${timeStr}${e.location ? '·' + tData(e.location) : ''}] ${tData(e.summary)}${e.emotionalImpact ? `（${e.emotionalImpact}）` : ''}`;
        }),
        ...recentImportantEvents.map(e => {
          const timeStr = formatEventTime(e.day);
          return `[${timeStr}${e.location ? '·' + tData(e.location) : ''}] ${tData(e.summary)}${e.emotionalImpact ? `（${e.emotionalImpact}）` : ''}`;
        }),
      ];
    }

    // 3. 获取最近对话（★ 明确标注说话者身份）
    const npcName = tData(memory.profile.name);
    const recentDialogues = memory.currentDialogueWindow.dialogues
      .slice(-CONFIG.MAX_CONTEXT_DIALOGUES)
      .map(d => {
        // 从NPC视角标注说话者
        if (d.speaker === npcName) {
          // NPC自己说的话
          return `${npcName}（我）: ${d.text}`;
        } else {
          // 其他人说的话（玩家或其他NPC）
          return `${d.speaker}: ${d.text}`;
        }
      });

    // 4. 获取对话模式
    const dialoguePatterns = memory.dialoguePatterns;

    return {
      reflections,
      backstoryReflections: backstoryRefs,
      gameReflections: gameRefs,
      relevantEvents,
      recentDialogues,
      dialoguePatterns,
    };
  }

  /**
   * 构建 LLM 提示词中的记忆部分
   */
  async buildMemoryPrompt(
    npcId: string,
    currentQuery: string,
    currentDay: number
  ): Promise<string> {
    const context = await this.getContextForLLM(npcId, currentQuery, currentDay);
    const memory = this.memories.get(npcId);
    
    if (!memory) return '';

    const parts: string[] = [];

    // 角色基本信息
    parts.push(isEnglish()
      ? `## 【Your Perception of "Zhou Chengyuan"】(This is your subjective viewpoint; you don't know he might be an impersonator)`
      : `## 【你对"周承远"的认知】（这是你的主观视角，你不知道他可能是替身）`);
    parts.push(`${isEnglish() ? '- Your relationship:' : '- 你们的关系：'} ${tData(memory.profile.relationship)}`);
    parts.push(`${isEnglish() ? '- Known since:' : '- 认识时间：'} ${tData(memory.profile.knownSince)}`);
    parts.push(`${isEnglish() ? '- What you call him:' : '- 你对他的称呼：'} ${tData(memory.profile.howSheCallsHim)}`);

    // ★ 长期印象（全部输出，分为背景印象和游戏中新形成的印象）
    if (context.reflections.length > 0) {
      parts.push(isEnglish()
        ? `\n## 【Your Impressions of Him】(These are your true inner feelings that affect your tone and attitude)`
        : `\n## 【你对他的印象】（这些是你内心真实的感受，影响你说话的态度和语气）`);
      if (context.backstoryReflections.length > 0) {
        parts.push(isEnglish() ? `### Long-held feelings:` : `### 一直以来的感觉：`);
        context.backstoryReflections.forEach((r, i) => {
          parts.push(`${i + 1}. ${r}`);
        });
      }
      if (context.gameReflections.length > 0) {
        parts.push(isEnglish() ? `### Recent changes in feelings:` : `### 最近的感受变化：`);
        context.gameReflections.forEach((r, i) => {
          parts.push(`${i + 1}. ${r}`);
        });
      }
    }

    // 相关记忆
    if (context.relevantEvents.length > 0) {
      parts.push(isEnglish()
        ? `\n## 【Things That Happened Between You】(Your memories)`
        : `\n## 【你们之间发生过的事】（你的记忆）`);
      context.relevantEvents.forEach(e => {
        parts.push(`- ${e}`);
      });
    }

    // 最近对话（★ 明确标注说话者名字）
    if (context.recentDialogues.length > 0) {
      const name = tData(memory.profile.name);
      parts.push(isEnglish()
        ? `\n## 【Recent Conversation】(${name} (me) indicates your own words)`
        : `\n## 【刚才的对话】（${name}（我）表示你自己说过的话）`);
      context.recentDialogues.forEach(d => {
        parts.push(d);
      });
    }

    // 对话模式
    parts.push(isEnglish() ? `\n## 【Your Speaking Style】` : `\n## 【你的说话方式】`);
    parts.push(`${isEnglish() ? '- Form of address:' : '- 称呼：'} ${context.dialoguePatterns.称呼}`);
    parts.push(`${isEnglish() ? '- Tone:' : '- 语气：'} ${context.dialoguePatterns.语气}`);
    if (context.dialoguePatterns.口癖?.length > 0) {
      parts.push(`${isEnglish() ? '- Speech habits:' : '- 口癖：'} ${context.dialoguePatterns.口癖.join('、')}`);
    }
    if (context.dialoguePatterns.敏感话题?.length > 0) {
      parts.push(`${isEnglish() ? '- Sensitive topics (answer carefully):' : '- 敏感话题（小心回答）：'} ${context.dialoguePatterns.敏感话题.join('、')}`);
    }

    // ★ 角色对玩家行为的偏好（影响情感反应）
    const prefs = memory.playerBehaviorPreferences;
    if (prefs) {
      parts.push(isEnglish()
        ? `\n## 【Your Reactions to His Behavior】(Important! Adjust your emotions based on his actions)`
        : `\n## 【你对他行为的反应】（重要！根据他的行为调整你的情感）`);
      if (prefs.喜欢的行为?.length > 0) {
        parts.push(`${isEnglish() ? '💕 Behaviors that make you happy:' : '💕 让你开心的行为：'} ${prefs.喜欢的行为.slice(0, 3).join('；')}`);
      }
      if (prefs.讨厌的行为?.length > 0) {
        parts.push(`${isEnglish() ? '💔 Behaviors that upset you:' : '💔 让你不开心的行为：'} ${prefs.讨厌的行为.slice(0, 3).join('；')}`);
      }
      if (prefs.情感触发) {
        parts.push(`${isEnglish() ? '- When affinity increases:' : '- 好感度上升时机：'} ${prefs.情感触发.好感度上升}`);
        parts.push(`${isEnglish() ? '- When affinity decreases:' : '- 好感度下降时机：'} ${prefs.情感触发.好感度下降}`);
      }
    }

    return parts.join('\n');
  }

  /**
   * 获取角色的对话模式
   */
  getDialoguePatterns(npcId: string): DialoguePatterns | undefined {
    return this.memories.get(npcId)?.dialoguePatterns;
  }

  /**
   * 获取角色的基本信息
   */
  getProfile(npcId: string): NPCMemoryData['profile'] | undefined {
    return this.memories.get(npcId)?.profile;
  }

  /**
   * 获取角色的所有反思/印象
   */
  getReflections(npcId: string): Reflection[] {
    return this.memories.get(npcId)?.reflections || [];
  }

  /**
   * 获取角色的游戏中新增的反思（排除背景故事）
   */
  getGameReflections(npcId: string): Reflection[] {
    const reflections = this.getReflections(npcId);
    return reflections.filter(r => r.createdAt !== 'backstory');
  }

  /**
   * 获取角色的背景故事反思
   */
  getBackstoryReflections(npcId: string): Reflection[] {
    const reflections = this.getReflections(npcId);
    return reflections.filter(r => r.createdAt === 'backstory');
  }

  /**
   * 生成每日反思总结
   * 基于当天的对话和事件，生成角色对玩家的新印象
   */
  async generateDailyReflection(
    npcId: string,
    day: number,
    llmClient: any
  ): Promise<Reflection | null> {
    const memory = this.memories.get(npcId);
    if (!memory) return null;

    // 获取当天的事件
    const todayEvents = memory.events.filter(e => e.day === day);
    if (todayEvents.length === 0) {
      // 当天没有互动，不生成反思
      return null;
    }

    // 获取当天的对话
    const dialogueWindow = memory.currentDialogueWindow;
    const todayDialogues = dialogueWindow.dialogues.filter(d => {
      // 简单判断：如果对话窗口有内容，认为是当天的
      return true;
    }).slice(-10); // 最近10条

    // 构建反思提示
    const profile = memory.profile;
    const existingReflections = memory.reflections.slice(-3).map(r => tData(r.summary));

    const npcName = tData(profile.name);
    const callHim = tData(profile.howSheCallsHim);
    const relationship = tData(profile.relationship);
    const eventsText = todayEvents.map(e => `- ${tData(e.summary)}`).join('\n');
    const dialoguesText = todayDialogues.length > 0
      ? todayDialogues.map(d => `${d.speaker}: ${d.text}`).join('\n')
      : '';
    const impressionsText = existingReflections.length > 0
      ? existingReflections.map(r => `- ${r}`).join('\n')
      : (isEnglish() ? '- No clear impression formed yet' : '- 还没有形成明确的印象');

    const prompt = isEnglish()
      ? `You are ${npcName}, a high school girl.
Your relationship with Zhou Chengyuan (you call him "${callHim}") is: ${relationship}

What happened today:
${eventsText}

${dialoguesText ? `Today's conversation snippets:\n${dialoguesText}` : ''}

Your previous impressions of him:
${impressionsText}

Write a brief first-person inner monologue summarizing your feelings or new understanding of him today.
Requirements:
1. One sentence, no more than 50 characters
2. Reflect your personality traits
3. Based on what happened today
4. Can be any genuine emotion: curiosity, heartflutter, worry, happiness, etc.

Output only this one sentence, nothing else.`
      : `你是${npcName}，一个高中女生。
你和周承远（你称呼他为"${callHim}"）的关系是：${relationship}

今天发生的事情：
${eventsText}

${dialoguesText ? `今天的对话片段：\n${dialoguesText}` : ''}

你之前对他的印象：
${impressionsText}

请用第一人称，写一句简短的内心独白，总结你今天对他的感受或新的认识。
要求：
1. 一句话，不超过50字
2. 体现你的性格特点
3. 基于今天发生的事情
4. 可以是疑惑、心动、担忧、开心等任何真实的情感

只输出这一句话，不要其他内容。`;

    try {
      // 调用 LLM 生成反思
      const response = await llmClient.callLLMDirect(prompt);
      if (!response || response.length < 5) return null;

      // 创建新的反思
      const reflection: Reflection = {
        id: `ref_${npcId}_day${day}_${Date.now()}`,
        summary: response.trim(),
        confidence: 0.8,
        createdAt: new Date().toISOString(),
        sourceEventIds: todayEvents.map(e => e.id),
      };

      // 添加嵌入向量
      reflection.embedding = await embeddingService.embed(reflection.summary);

      // 保存到记忆
      memory.reflections.push(reflection);

      // 限制反思数量
      if (memory.reflections.length > CONFIG.MAX_REFLECTIONS) {
        // 保留背景故事反思，只删除游戏中的旧反思
        const backstoryRefs = memory.reflections.filter(r => r.createdAt === 'backstory');
        const gameRefs = memory.reflections.filter(r => r.createdAt !== 'backstory');
        gameRefs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        memory.reflections = [...backstoryRefs, ...gameRefs.slice(0, CONFIG.MAX_REFLECTIONS - backstoryRefs.length)];
      }

      console.log(`💭 ${tData(profile.name)} 的每日反思：${reflection.summary}`);
      return reflection;
    } catch (error) {
      console.error('生成每日反思失败:', error);
      return null;
    }
  }

  // ============ 相册记忆功能 ============

  /**
   * 获取角色的所有相册记忆
   */
  getAlbumMemories(npcId: string): AlbumMemory[] {
    return this.memories.get(npcId)?.albumMemories || [];
  }

  /**
   * 检查记忆是否已解锁
   */
  isMemoryUnlocked(npcId: string, memoryId: string, currentAffinity: number): boolean {
    const memory = this.memories.get(npcId);
    if (!memory?.albumMemories) return false;

    const albumMemory = memory.albumMemories.find(m => m.id === memoryId);
    if (!albumMemory) return false;

    const condition = albumMemory.unlockCondition;
    if (condition.type === 'affinity') {
      return currentAffinity >= (condition.value as number);
    }
    // 其他条件类型可以后续扩展
    return false;
  }

  /**
   * 获取角色相册的解锁状态
   */
  getAlbumStatus(npcId: string, currentAffinity: number): {
    memories: Array<AlbumMemory & { unlocked: boolean }>;
    unlockedCount: number;
    totalCount: number;
    nextUnlockAffinity: number | null;
  } {
    const albumMemories = this.getAlbumMemories(npcId);
    
    const memoriesWithStatus = albumMemories.map(m => ({
      ...m,
      unlocked: this.isMemoryUnlocked(npcId, m.id, currentAffinity),
    }));

    const unlockedCount = memoriesWithStatus.filter(m => m.unlocked).length;
    const totalCount = memoriesWithStatus.length;

    // 找到下一个可解锁的记忆需要的好感度
    const lockedMemories = memoriesWithStatus
      .filter(m => !m.unlocked && m.unlockCondition.type === 'affinity')
      .sort((a, b) => (a.unlockCondition.value as number) - (b.unlockCondition.value as number));
    
    const nextUnlockAffinity = lockedMemories.length > 0 
      ? (lockedMemories[0].unlockCondition.value as number) 
      : null;

    return {
      memories: memoriesWithStatus,
      unlockedCount,
      totalCount,
      nextUnlockAffinity,
    };
  }

  /**
   * 获取指定记忆的详情
   */
  getMemoryDetail(npcId: string, memoryId: string): AlbumMemory | undefined {
    const memory = this.memories.get(npcId);
    return memory?.albumMemories?.find(m => m.id === memoryId);
  }

  /**
   * 获取所有 NPC 的 ID 列表
   */
  getAllNpcIds(): string[] {
    return Array.from(this.memories.keys());
  }

  /**
   * 获取今天与某个NPC的对话次数（替代旧 MemoryManager.getTodayInteractionCount）
   */
  getTodayInteractionCount(npcId: string, currentDay: number): number {
    const memory = this.memories.get(npcId);
    if (!memory) return 0;
    // 统计对话窗口中属于今天的对话条数
    return memory.currentDialogueWindow.dialogues.filter(d => d.day === currentDay).length;
  }

  /**
   * 获取最近对话的格式化字符串数组（替代旧 MemoryManager.getRecentHistory）
   * 返回 "speaker: text" 格式的字符串数组
   */
  getRecentDialogueStrings(npcId: string, count: number = 8): string[] {
    const memory = this.memories.get(npcId);
    if (!memory) return [];
    return memory.currentDialogueWindow.dialogues
      .slice(-count)
      .map(d => `${d.speaker}: ${d.text}`);
  }

  /**
   * 序列化（用于存档）
   */
  serialize(): object {
    const data: Record<string, any> = {};
    for (const [npcId, memory] of this.memories) {
      data[npcId] = {
        events: memory.events.filter(e => !e.id.startsWith('evt_nn_') && !e.id.startsWith('evt_ls_') && !e.id.startsWith('evt_sz_')), // 只保存游戏中新增的事件
        reflections: memory.reflections.filter(r => r.createdAt !== 'backstory'), // 只保存游戏中新增的印象
        currentDialogueWindow: memory.currentDialogueWindow,
      };
    }
    return {
      memories: data,
      dialogueIdCounter: this.dialogueIdCounter,
      eventIdCounter: this.eventIdCounter,
    };
  }

  /**
   * 反序列化（用于读档）
   */
  deserialize(data: any): void {
    if (!data) return;

    // 重新加载初始记忆
    this.loadInitialMemories();

    // 合并存档数据
    if (data.memories) {
      for (const [npcId, savedData] of Object.entries(data.memories) as [string, any][]) {
        const memory = this.memories.get(npcId);
        if (memory) {
          // 合并事件
          if (savedData.events) {
            memory.events.push(...savedData.events);
          }
          // 合并印象
          if (savedData.reflections) {
            memory.reflections.push(...savedData.reflections);
          }
          // 恢复对话窗口
          if (savedData.currentDialogueWindow) {
            memory.currentDialogueWindow = savedData.currentDialogueWindow;
          }
        }
      }
    }

    if (data.dialogueIdCounter) this.dialogueIdCounter = data.dialogueIdCounter;
    if (data.eventIdCounter) this.eventIdCounter = data.eventIdCounter;
  }
}

// 单例导出
export const npcMemoryService = new NPCMemoryService();
