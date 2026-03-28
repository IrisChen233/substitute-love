/**
 * MemoryManager - NPC记忆系统
 * 记录对话内容、地点、时间等完整元数据
 */

import { t } from '../i18n/i18n';

export interface MemoryEntry {
  id: string;
  npcId: string;
  speaker: string;       // 说话者（玩家/NPC名字/旁白）
  text: string;           // 对话内容
  day: number;            // 第几天
  slot: string;           // 时段 morning/afternoon/evening
  location: string;       // 地点ID
  locationName: string;   // 地点名称
  timestamp: number;      // 时间戳
  type: 'dialogue' | 'narration' | 'choice' | 'event' | 'player'; // 记忆类型
  importance: number;     // 重要性 1-5（5最重要）
  tags: string[];         // 标签（如 'first_meet', 'confession', 'crisis'）
}

export interface MemoryContext {
  day: number;
  slot: string;
  location: string;
  locationName: string;
}

const MAX_SHORT_TERM = 20;   // 短期记忆最多20条
const MAX_LONG_TERM = 100;   // 长期记忆最多100条

export class MemoryManager {
  private shortTerm: Map<string, MemoryEntry[]> = new Map();  // 按NPC分组的短期记忆
  private longTerm: MemoryEntry[] = [];                        // 重要事件的长期记忆
  private currentContext: MemoryContext = { day: 1, slot: 'morning', location: 'classroom', locationName: 'classroom' };
  private memoryIdCounter = 0;

  /**
   * 设置当前上下文（每次场景切换时调用）
   */
  setContext(ctx: Partial<MemoryContext>): void {
    this.currentContext = { ...this.currentContext, ...ctx };
  }

  getContext(): MemoryContext {
    return { ...this.currentContext };
  }

  /**
   * 记录一条对话
   */
  addDialogue(npcId: string, speaker: string, text: string, importance: number = 1, tags: string[] = []): void {
    const entry: MemoryEntry = {
      id: `mem_${++this.memoryIdCounter}`,
      npcId,
      speaker,
      text,
      day: this.currentContext.day,
      slot: this.currentContext.slot,
      location: this.currentContext.location,
      locationName: this.currentContext.locationName,
      timestamp: Date.now(),
      type: 'dialogue',
      importance,
      tags,
    };

    // 添加到短期记忆
    if (!this.shortTerm.has(npcId)) {
      this.shortTerm.set(npcId, []);
    }
    const npcMemory = this.shortTerm.get(npcId)!;
    npcMemory.push(entry);

    // 短期记忆溢出时，将重要的转移到长期
    while (npcMemory.length > MAX_SHORT_TERM) {
      const oldest = npcMemory.shift()!;
      if (oldest.importance >= 3) {
        this.addToLongTerm(oldest);
      }
    }
  }

  /**
   * 记录玩家输入
   */
  addPlayerMessage(npcId: string, text: string): void {
    this.addDialogue(npcId, t('memory.player'), text, 1, ['player_input']);
  }

  /**
   * 记录NPC回复
   */
  addNPCMessage(npcId: string, npcName: string, text: string, importance: number = 1): void {
    this.addDialogue(npcId, npcName, text, importance);
  }

  /**
   * 记录重要事件
   */
  addEvent(npcId: string, description: string, importance: number = 4, tags: string[] = []): void {
    const entry: MemoryEntry = {
      id: `mem_${++this.memoryIdCounter}`,
      npcId,
      speaker: t('memory.system'),
      text: description,
      day: this.currentContext.day,
      slot: this.currentContext.slot,
      location: this.currentContext.location,
      locationName: this.currentContext.locationName,
      timestamp: Date.now(),
      type: 'event',
      importance,
      tags,
    };
    this.addToLongTerm(entry);
  }

  /**
   * 记录玩家选择
   */
  addChoice(npcId: string, choiceText: string, tags: string[] = []): void {
    const entry: MemoryEntry = {
      id: `mem_${++this.memoryIdCounter}`,
      npcId: npcId || 'system',
      speaker: t('memory.playerChoice'),
      text: choiceText,
      day: this.currentContext.day,
      slot: this.currentContext.slot,
      location: this.currentContext.location,
      locationName: this.currentContext.locationName,
      timestamp: Date.now(),
      type: 'choice',
      importance: 3,
      tags: ['choice', ...tags],
    };
    this.addToLongTerm(entry);
  }

  private addToLongTerm(entry: MemoryEntry): void {
    this.longTerm.push(entry);
    if (this.longTerm.length > MAX_LONG_TERM) {
      // 保留重要性高的，删除低的
      this.longTerm.sort((a, b) => b.importance - a.importance);
      this.longTerm = this.longTerm.slice(0, MAX_LONG_TERM);
    }
  }

  /**
   * 获取某个NPC的最近对话历史（用于LLM上下文）
   */
  getRecentHistory(npcId: string, count: number = 8): string[] {
    const memories = this.shortTerm.get(npcId) || [];
    return memories.slice(-count).map(m => {
      const prefix = m.type === 'event' ? t('memory.eventPrefix') : m.speaker;
      return `${prefix}: ${m.text}`;
    });
  }

  /**
   * 获取某个NPC的完整上下文摘要（用于LLM系统提示）
   */
  getNPCContextSummary(npcId: string): string {
    const short = this.shortTerm.get(npcId) || [];
    const long = this.longTerm.filter(m => m.npcId === npcId || m.npcId === 'system');

    const parts: string[] = [];

    // 长期记忆中的重要事件
    if (long.length > 0) {
      const events = long
        .filter(m => m.importance >= 3)
        .sort((a, b) => a.day - b.day)
        .slice(-5)
        .map(m => t('album.dayText', { day: String(m.day) }) + m.locationName + ': ' + m.text);
      if (events.length > 0) {
        parts.push(t('memory.importantEvents') + '\n' + events.join('\n'));
      }
    }

    // 最近对话
    if (short.length > 0) {
      const recent = short.slice(-6).map(m => {
        const loc = m.location !== this.currentContext.location ? t('memory.atLocation', { location: m.locationName }) : '';
        return `${m.speaker}${loc}: ${m.text}`;
      });
      parts.push(t('memory.recentDialogue') + '\n' + recent.join('\n'));
    }

    // 当前场景
    const slotDisplay = this.currentContext.slot === 'morning' ? t('time.morning') : this.currentContext.slot === 'noon' ? t('save.slotNoon') : this.currentContext.slot === 'afternoon' ? t('time.afternoon') : t('time.evening');
    const locKey = 'locations.' + this.currentContext.locationName;
    const locDisplay = t(locKey) !== locKey ? t(locKey) : this.currentContext.locationName;
    parts.push(t('memory.currentScene') + '\n' + t('memory.sceneDesc', { day: String(this.currentContext.day), slot: slotDisplay, location: locDisplay }));

    return parts.join('\n\n');
  }

  /**
   * 获取今天和某个NPC的交互次数
   */
  getTodayInteractionCount(npcId: string): number {
    const memories = this.shortTerm.get(npcId) || [];
    return memories.filter(m => m.day === this.currentContext.day).length;
  }

  /**
   * 搜索特定标签的记忆
   */
  findByTag(tag: string): MemoryEntry[] {
    const results: MemoryEntry[] = [];
    for (const [, memories] of this.shortTerm) {
      results.push(...memories.filter(m => m.tags.includes(tag)));
    }
    results.push(...this.longTerm.filter(m => m.tags.includes(tag)));
    return results.sort((a, b) => a.timestamp - b.timestamp);
  }

  /**
   * 序列化
   */
  serialize(): object {
    return {
      shortTerm: Object.fromEntries(
        Array.from(this.shortTerm.entries()).map(([k, v]) => [k, v])
      ),
      longTerm: this.longTerm,
      currentContext: this.currentContext,
      memoryIdCounter: this.memoryIdCounter,
    };
  }

  deserialize(data: any): void {
    if (data.shortTerm) {
      this.shortTerm = new Map(Object.entries(data.shortTerm) as [string, MemoryEntry[]][]);
    }
    if (data.longTerm) this.longTerm = data.longTerm;
    if (data.currentContext) this.currentContext = data.currentContext;
    if (data.memoryIdCounter) this.memoryIdCounter = data.memoryIdCounter;
  }
}
